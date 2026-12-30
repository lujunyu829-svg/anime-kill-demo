import { bleachActives } from "../bleach-data.js";

const BLEACH_IDS = new Set(["ichigo", "rukia", "byakuya", "hitsugaya", "kenpachi", "urahara", "aizen", "orihime", "uryu", "ulquiorra"]);
const BLEACH_DAMAGE_CARDS = new Set(["dimensional_barrage", "rift_invasion", "will_duel", "mind_burn", "energy_collapse"]);
const BLEACH_FORM_NAMES = {
  ichigo: "天锁斩月",
  byakuya: "千本桜景严",
  kenpachi: "卍解",
  urahara: "观音开红姬改",
  aizen: "崩玉解放",
  ulquiorra: "归刃·黑翼大魔"
};

export function isBleachCharacter(value) {
  return BLEACH_IDS.has(typeof value === "string" ? value : value?.characterId || value?.id);
}

export function initializeBleachState(player) {
  if (isBleachCharacter(player)) player.bleach = {};
}

export function bleachExtraAttacks(player) {
  return Number(player?.characterId === "ichigo" && Boolean(player.bleach?.form));
}

export function bleachUnlimitedRange(player) { return Boolean(bleachExtraAttacks(player)); }

export function bleachRangeBonus(player, card) {
  return Number(player?.characterId === "kenpachi" && card?.id === "attack" && Boolean(player.bleach?.range));
}

export function bleachCardBlocked(player, card, targetId) {
  return Boolean(player?.turnFlags?.bleachThaw &&
    (card.id === "attack" || (card.id === "adapt" && targetId != null && targetId !== player.id) || BLEACH_DAMAGE_CARDS.has(card.id)));
}

function bleachTargets(game, sourceId, range, ally, includeSelf = false) {
  return game.players.filter(target => target.alive && (target.id === sourceId
    ? includeSelf
    : game.distance(sourceId, target.id) <= range && (game.mode.id === "classic8" || game.isAlly(sourceId, target.id) === ally)))
    .map(target => target.id);
}

function reconstructionOptions(target) {
  return [
    target.hp < target.maxHp && { value: "heal", label: "回复1点体力" },
    target.poison > 0 && { value: "poison", label: "清除1层毒素" },
    target.frozenDraw > 0 && { value: "frozenDraw", label: "清除摸牌冻结" },
    target.energyLocked && { value: "energyLocked", label: "清除能量封锁" }
  ].filter(Boolean);
}

function availableEquipment(game, target) {
  return game.discard.filter(card => card.type === "equipment" && !target.equipment[card.slot]);
}

export function getBleachActive(game, id) {
  const player = game.player(id);
  const base = bleachActives[player?.characterId];
  if (!base || !player.bleach?.form) return base;
  switch (player.characterId) {
    case "ichigo": return { ...base, name: "黑色月牙", effect: "bleachBlackGetsuga", text: "无视距离，对一名敌人发动1伤害、需2张防御的技能攻击。" };
    case "byakuya": return { ...base, name: "歼景", effect: "bleachSwordCircle", target: "enemy", text: "对距离2内一名敌人发动2伤害、需2张防御的技能攻击。" };
    case "urahara": return { ...base, name: "重构", effect: "bleachReconstruct", costText: "1能量", text: "令距离2内一名友方回复1体力，或清除1层毒素、摸牌冻结、能量封锁中的一项。" };
    case "ulquiorra": return { ...base, name: "黑虚闪", effect: "bleachBlackCero", text: "对距离3内一名敌人发动1伤害、需2张防御的技能攻击。" };
    default: return base;
  }
}

export function getBleachActiveTargets(game, id) {
  const player = game.player(id);
  const skill = getBleachActive(game, id);
  if (!player?.alive || !player.bleach || !skill || player.turnFlags.activeUsed || player.energy < skill.cost) return [];
  const enemies = range => bleachTargets(game, id, range, false);
  const allies = () => bleachTargets(game, id, 2, true, true);
  switch (skill.effect) {
    case "bleachBlackGetsuga": return enemies(Infinity);
    case "bleachBlackCero": return enemies(3);
    case "bleachBow": return (player.bleach.arrows || 0) > 0 ? enemies(3) : [];
    case "bleachEyepatch": return player.bleach.form ? [] : [id];
    case "bleachPetal": return player.hand.some(card => card.type === "basic")
      ? allies().filter(target => target !== id && player.bleach.petals?.targetId !== target) : [];
    case "bleachRework": return player.hand.length ? allies().filter(target => availableEquipment(game, game.player(target)).length) : [];
    case "bleachReconstruct": return allies().filter(target => reconstructionOptions(game.player(target)).length);
    case "bleachShield": return allies().filter(target => game.player(target).shield < 3);
    default: return enemies(2);
  }
}

function bleachAttack(game, sourceId, targetId, damage, requiredGuards, origin = "active", onComplete = null) {
  const result = game.beginAttack({ sourceId, targetId, damage, requiredGuards, origin, onComplete });
  return { ...result, pending: Boolean(game.pendingChoice || game.pendingDiscard || game.pendingResponse) };
}

function reconstruct(game, id, targetId) {
  const target = game.player(targetId), options = reconstructionOptions(target);
  return game.requestChoice(id, {
    title: "重构",
    text: `选择为${game.nameOf(targetId)}进行一次回复或净化。`,
    options,
    aiChoice: target.hp <= 2 && target.hp < target.maxHp ? "heal" : options.find(option => option.value === "poison")?.value,
    onResolve: value => {
      if (value === "heal") game.resolveHeal(id, targetId);
      else if (value === "poison") target.poison = Math.max(0, target.poison - 1);
      else if (value === "frozenDraw") target.frozenDraw = 0;
      else if (value === "energyLocked") target.energyLocked = false;
    }
  });
}

function reworkEquipment(game, player, target) {
  const aiCost = player.human ? null : [...player.hand].sort((a, b) => game.aiCardValue(player, a) - game.aiCardValue(player, b))[0];
  const options = availableEquipment(game, target)
    .sort((a, b) => game.aiEquipmentValue(b) - game.aiEquipmentValue(a))
    .map(card => ({ value: card.uid, label: `装备【${card.name}】` }));
  return game.requestDiscard(player.id, 1, {
    reason: "红姬改造：请选择1张手牌弃置",
    allowedUids: aiCost ? [aiCost.uid] : null,
    onComplete: removed => {
      if (!removed.length) return;
      game.requestChoice(player.id, {
        title: "红姬改造：选择装备",
        options,
        aiChoice: options[0]?.value,
        onResolve: uid => {
          const index = game.discard.findIndex(card => card.uid === uid && !target.equipment[card.slot]);
          if (index === -1 || !target.alive) return;
          const [card] = game.discard.splice(index, 1);
          game.moveEquipment(target.id, card.slot, card, player.id);
          game.log("event", `${game.nameOf(target.id)}装上了【${card.name}】`);
        }
      });
    }
  });
}

export function useBleachActive(game, id, targetId) {
  if (!getBleachActiveTargets(game, id).includes(targetId)) return { ok: false, reason: "消耗不足或目标不合法" };
  const player = game.player(id), target = game.player(targetId), skill = getBleachActive(game, id), state = player.bleach;
  player.energy -= skill.cost;
  player.turnFlags.activeUsed = true;
  game.log("signature", `${game.nameOf(id)}发动主动技「${skill.name}」`);
  switch (skill.effect) {
    case "bleachBlackGetsuga":
    case "bleachBlackCero": return bleachAttack(game, id, targetId, 1, 2);
    case "bleachSwordCircle": return bleachAttack(game, id, targetId, 2, 2);
    case "bleachGetsuga":
    case "bleachCero": return bleachAttack(game, id, targetId, 1, 1);
    case "bleachMoon":
      state.moon = { targetId, press: true };
      break;
    case "bleachPetal": state.petals = { targetId }; break;
    case "bleachFrost":
      if (!game.legacy05 && !state.iceFlowers) game.draw(id, 1);
      state.frost = { targetId };
      break;
    case "bleachEyepatch":
      state.eyepatch = true;
      game.loseHp(id, 1, null, "bleachEyepatch");
      break;
    case "bleachRework": return reworkEquipment(game, player, target);
    case "bleachReconstruct": return reconstruct(game, id, targetId);
    case "bleachMirror":
      if (!game.legacy05) game.draw(id, 1);
      state.mirror = { targetId };
      break;
    case "bleachShield": {
      if (game.gainShield(targetId, 1, id) > 0 && targetId !== id) {
        if (state.shieldRound !== game.round) state.shieldPositions = {};
        state.shieldRound = game.round;
        (state.shieldPositions[targetId] ||= []).push(target.shield);
      }
      break;
    }
    case "bleachBow":
      state.arrows -= 1;
      return bleachAttack(game, id, targetId, 1, 1);
  }
  return { ok: true };
}

export function getBleachSignatureTargets(game, id) {
  const player = game.player(id), state = player?.bleach;
  if (!player?.alive || !state || state.form) return [];
  switch (player.characterId) {
    case "ichigo":
    case "aizen": return state.released ? [] : [id];
    case "kenpachi":
    case "ulquiorra": return !state.released && player.hp <= 2 ? [id] : [];
    case "byakuya": return [id];
    case "hitsugaya": return state.iceFlowers ? [] : [id];
    case "rukia": return state.moon && game.player(state.moon.targetId)?.alive ? [state.moon.targetId] : [];
    case "urahara": return bleachTargets(game, id, 2, true, true).filter(target => reconstructionOptions(game.player(target)).length);
    case "orihime": return bleachTargets(game, id, 2, true, true).filter(target => state.rejection?.targetId !== target);
    case "uryu": return state.arrows > 0 ? bleachTargets(game, id, 3, false) : [];
    default: return [];
  }
}

function setBleachForm(game, player, duration, once = false) {
  player.bleach.form = { name: BLEACH_FORM_NAMES[player.characterId], turn: game.turnNumber, duration };
  if (once) player.bleach.released = true;
}

export function useBleachSignature(game, id, targetId) {
  if (!getBleachSignatureTargets(game, id).includes(targetId)) return { ok: false, reason: "目标不合法" };
  const player = game.player(id), state = player.bleach;
  switch (player.characterId) {
    case "ichigo":
      setBleachForm(game, player, "nextEnd", true);
      player.attackLimit += 1;
      break;
    case "rukia":
      if (!game.legacy05) game.draw(id, 1);
      delete state.moon;
      return bleachAttack(game, id, targetId, 2, 2, "signature", () => {
        if (player.alive && !game.winner) player.turnFlags.bleachThaw = true;
      });
    case "byakuya": setBleachForm(game, player, "nextEnd"); break;
    case "hitsugaya": state.iceFlowers = 3; break;
    case "kenpachi":
      delete state.eyepatch;
      setBleachForm(game, player, "end", true);
      break;
    case "urahara":
      setBleachForm(game, player, "nextEnd");
      return reconstruct(game, id, targetId);
    case "aizen":
      setBleachForm(game, player, "nextStart", true);
      game.gainShield(id, 2, id);
      break;
    case "orihime": state.rejection = { targetId }; break;
    case "uryu": {
      const required = state.arrows + 1;
      state.arrows = 0;
      return bleachAttack(game, id, targetId, 2, required, "signature");
    }
    case "ulquiorra":
      setBleachForm(game, player, "nextEnd", true);
      game.gainShield(id, 1, id);
      break;
  }
  return { ok: true };
}

export function offerBleachAttack(game, attack, resume) {
  const { sourceId, targetId } = attack;
  const source = game.player(sourceId), target = game.player(targetId);
  const context = game.activeCardContext;
  if (attack.origin !== "attack" || context?.sourceId !== sourceId || context.card?.id !== "attack") return null;
  const state = source.bleach;
  const frostOwner = game.players.find(player => player.alive && player.bleach?.frost?.targetId === sourceId);
  const petalOwner = game.players.find(player => player.alive && player.bleach?.petals?.targetId === targetId);
  const mirror = target.bleach?.mirror?.targetId === sourceId;
  const moon = state?.moon?.targetId === targetId && state.moon.press;
  const transformedKenpachi = source.characterId === "kenpachi" && state?.form;
  if (!moon && !state?.eyepatch && !state?.range && !transformedKenpachi && !mirror && !frostOwner && !petalOwner) return null;
  const payload = { ...attack, ordinaryAttack: true };
  const petals = () => {
    if (!petalOwner?.alive) return resume(payload);
    delete petalOwner.bleach.petals;
    const basic = petalOwner.hand.filter(card => card.type === "basic");
    if (!basic.length || payload.requiredGuards <= 0) return resume(payload);
    const cheapest = [...basic].sort((a, b) => game.aiCardValue(petalOwner, a) - game.aiCardValue(petalOwner, b))[0];
    const available = game.guardResources(targetId, true);
    return game.requestChoice(petalOwner.id, {
      title: "千本桜",
      text: `你可弃1张基础牌，为${game.nameOf(targetId)}补1张防御。`,
      options: [{ value: "pass", label: "保留手牌" }, ...basic.map(card => ({ value: card.uid, label: `弃置【${card.name}】` }))],
      aiChoice: game.aiIsAlly(petalOwner.id, targetId) && available + 1 === payload.requiredGuards ? cheapest.uid : "pass",
      onResolve: uid => {
        if (uid !== "pass" && game.discardCost(petalOwner.id, uid)) payload.bleachPetalGuard = 1;
        resume(payload);
      }
    });
  };
  const frost = () => {
    if (!frostOwner?.alive) return petals();
    delete frostOwner.bleach.frost;
    if (!source.hand.length) {
      payload.damage = Math.max(0, payload.damage - 1);
      return petals();
    }
    const cheapest = [...source.hand].sort((a, b) => game.aiCardValue(source, a) - game.aiCardValue(source, b))[0];
    return game.requestChoice(sourceId, {
      title: "冰缚",
      text: "弃置另一张手牌以保持突击伤害；否则伤害减少1。",
      options: [{ value: "pass", label: "伤害 −1" }, ...source.hand.map(card => ({ value: card.uid, label: `弃置【${card.name}】` }))],
      aiChoice: payload.damage > target.shield && target.hand.length < payload.requiredGuards ? cheapest.uid : "pass",
      onResolve: uid => {
        if (uid === "pass" || !game.discardCost(sourceId, uid)) payload.damage = Math.max(0, payload.damage - 1);
        petals();
      }
    });
  };
  if (moon) {
    state.moon.press = false;
    payload.requiredGuards += 1;
  }
  if (state?.range) delete state.range;
  if (state?.eyepatch) {
    delete state.eyepatch;
    payload.damage += 1;
  }
  if (transformedKenpachi) {
    payload.damage += 1;
    payload.requiredGuards += 1;
    const firstEvent = game.eventHistory.length;
    payload.onComplete = () => {
      const hit = game.eventHistory.slice(firstEvent).some(event =>
        event.type === "damageApplied" && event.sourceId === sourceId && event.targetId === targetId
        && event.cardUid === context.card.uid && event.actualHpLoss > 0);
      if (hit && source.alive && !game.winner) game.loseHp(sourceId, 1, null, "bleachRecoil", attack.onComplete);
      else attack.onComplete?.();
    };
  }
  if (mirror) {
    delete target.bleach.mirror;
    const free = Boolean(target.bleach.form);
    const hand = target.hand;
    if (free || hand.length) {
      const options = free ? [{ value: "use", label: "消除突击" }]
        : hand.map(card => ({ value: card.uid, label: `弃置【${card.name}】并消除突击` }));
      const cheapest = [...hand].sort((a, b) => game.aiCardValue(target, a) - game.aiCardValue(target, b))[0];
      return game.requestChoice(targetId, {
        title: "镜花水月",
        options: [{ value: "pass", label: "保留手牌，正常结算" }, ...options],
        aiChoice: free || (payload.damage > target.shield && game.guardResources(targetId, true) < payload.requiredGuards)
          ? (free ? "use" : cheapest.uid) : "pass",
        onResolve: uid => {
          if (uid !== "pass" && (free || game.discardCost(targetId, uid))) {
            game.notifyCardCancelled(sourceId, "镜花水月", context.card, targetId, targetId);
            attack.onComplete?.();
          } else frost();
        }
      });
    }
  }
  return frost();
}

export function offerBleachDamage(game, damage, resume) {
  const { targetId, amount, ordinaryAttack } = damage;
  if (!ordinaryAttack || amount <= 0) return null;
  const owner = game.players.find(player => player.alive && player.bleach?.iceFlowers > 0);
  if (!owner) return null;
  return game.requestChoice(owner.id, {
    title: "大红莲冰轮丸",
    text: `是否消耗1枚冰花，令${game.nameOf(targetId)}受到的伤害减少1？`,
    options: [{ value: "pass", label: "保留冰花" }, { value: "use", label: "消耗1枚冰花" }],
    aiChoice: game.aiIsAlly(owner.id, targetId) ? "use" : "pass",
    onResolve: choice => {
      if (choice === "use") {
        owner.bleach.iceFlowers -= 1;
        owner.stats.protected++;
        game.log("event", `${game.nameOf(owner.id)}消耗冰花，令伤害−1`);
        resume(Math.max(0, amount - 1));
      } else resume(amount);
    }
  });
}

export function reduceBleachHpLoss(game, { targetId, amount }) {
  if (amount <= 0) return amount;
  const owner = game.players.find(player => player.alive && player.bleach?.rejection?.targetId === targetId);
  if (!owner) return amount;
  delete owner.bleach.rejection;
  owner.stats.protected += Math.min(amount, 2);
  game.log("event", `${game.nameOf(owner.id)}以双天归盾抵消${Math.min(amount, 2)}点伤害`);
  return Math.max(0, amount - 2);
}

function chargeArrow(player) {
  if (player?.characterId !== "uryu" || !player.alive || !player.bleach || player.roundFlags.bleachArrow) return;
  player.roundFlags.bleachArrow = true;
  player.bleach.arrows = Math.min(2, (player.bleach.arrows || 0) + 1);
}

export function handleBleachEvent(game, event) {
  const source = game.player(event.sourceId), target = game.player(event.targetId);
  const player = game.player(event.playerId);
  const state = player?.bleach;
  switch (event.type) {
    case "turnStart":
      if (!state) break;
      if (!game.legacy05 && player.characterId === "kenpachi") game.draw(player.id, player.maxHp - player.hp);
      for (const effect of ["moon", "petals", "frost", "mirror", "rejection", "iceFlowers"]) delete state[effect];
      if (state.form?.duration === "nextStart") delete state.form;
      break;
    case "turnEnd":
      if (!state) break;
      delete player.turnFlags.bleachThaw;
      delete state.eyepatch;
      if (state.range?.turn < game.turnNumber) delete state.range;
      if (state.form?.duration === "end" || (state.form?.duration === "nextEnd" && state.form.turn < game.turnNumber)) delete state.form;
      break;
    case "playerEliminated":
      if (state) player.bleach = {};
      for (const owner of game.players) {
        if (!owner.bleach) continue;
        for (const key of ["moon", "petals", "frost", "mirror", "rejection"]) {
          if (owner.bleach[key]?.targetId === event.playerId) delete owner.bleach[key];
        }
        if (owner.bleach.shieldPositions) delete owner.bleach.shieldPositions[event.playerId];
      }
      break;
    case "attackFullyDefended":
      if (!(event.requiredGuards > 0)) break;
      if (source?.alive && source.characterId === "ichigo" && source.bleach && event.ordinaryAttack && !source.roundFlags.bleachResolve) {
        source.roundFlags.bleachResolve = true;
        game.gainEnergy(source.id, 1);
      }
      chargeArrow(target);
      break;
    case "damageApplied":
      if (event.actualHpLoss <= 0) break;
      if (event.ordinaryAttack) chargeArrow(source);
      if (target?.characterId === "kenpachi" && target.bleach && source?.alive && source.id !== target.id
        && !game.aiIsAlly(target.id, source.id) && !target.roundFlags.bleachRange) {
        target.roundFlags.bleachRange = true;
        target.bleach.range = { turn: game.turnNumber };
      }
      if (target?.characterId === "ulquiorra" && target.bleach && target.hp > 0 && event.actualHpLoss >= 2 && !target.roundFlags.bleachFortitude) {
        target.roundFlags.bleachFortitude = true;
        game.gainEnergy(target.id, 1);
      }
      break;
    case "equipmentChanged":
      if (!event.entered || event.left) break;
      for (const owner of game.players) {
        if (owner.alive && owner.characterId === "urahara" && owner.bleach && owner.id !== event.targetId && !owner.roundFlags.bleachRefit
          && game.aiIsAlly(owner.id, event.targetId)) {
          owner.roundFlags.bleachRefit = true;
          game.gainEnergy(owner.id, 1);
        }
      }
      break;
    case "shieldAbsorbed":
    case "shieldSpent":
      if (event.amount <= 0) break;
      for (const owner of game.players) {
        if (!owner.alive || owner.characterId !== "orihime" || owner.bleach?.shieldRound !== game.round) continue;
        const positions = owner.bleach.shieldPositions[event.targetId];
        if (!positions?.length) continue;
        owner.bleach.shieldPositions[event.targetId] = positions.map(position => position - event.amount).filter(position => position > 0);
        if (event.type === "shieldAbsorbed" && positions[0] <= event.amount && !owner.roundFlags.bleachShieldEnergy) {
          owner.roundFlags.bleachShieldEnergy = true;
          game.gainEnergy(owner.id, 1);
        }
      }
      break;
  }
}

function canReachOrdinaryAttack(game, source, target) {
  return source.alive && source.id !== target.id && game.distance(source.id, target.id) <= game.attackRange(source.id);
}

function attackThreat(game, source, target) {
  if (!canReachOrdinaryAttack(game, source, target) || !source.hand.length) return 0;
  return Math.min(source.hand.length, 4) + Number(Boolean(source.equipment.weapon)) + Number(source.hp >= 3);
}

export function scoreBleachAttack(game, id, targetId) {
  const actor = game.player(id), target = game.player(targetId);
  const ignoresArmor = actor.equipment.weapon?.id === "piercer";
  const armor = Number(!ignoresArmor && target.armorReady && target.equipment.armor?.id === "armor");
  const damage = 2 + Number(Boolean(actor.turnFlags.nextAttackBonus)) - target.shield - armor;
  const blocked = target.characterId === "gaara" && target.hand.length > 0 && !target.roundFlags.sandShield;
  if (damage <= 0 || blocked) return -Infinity;
  return 60 + (damage >= target.hp ? 18 : 0) - target.hp * 5 - target.hand.length * 7 - target.shield * 5 - armor * 6;
}

export function scoreBleachTarget(game, id, targetId, signature = false) {
  const actor = game.player(id), target = game.player(targetId);
  const skill = signature ? game.characterOf(actor).signature : getBleachActive(game, id);
  const ally = game.aiIsAlly(id, targetId);
  if ((skill.target === "enemy" && ally) || (skill.target === "ally" && !ally)) return -Infinity;
  const friendly = skill.target === "ally";
  let score = friendly
    ? 40 + (target.maxHp - target.hp) * 7 + (target.hp <= 2 ? 8 : 0) - target.shield * 3
    : skill.target === "enemy" ? 70 - target.hp * 4 - target.shield * 4 - target.hand.length : 52;
  if (signature) {
    if (actor.characterId === "ichigo" && !actor.hand.some(card => card.id === "attack" || card.id === "adapt")) return -Infinity;
    if (actor.characterId === "kenpachi") {
      const strike = actor.hand.find(card => card.id === "attack");
      const candidates = strike && actor.attacksUsed < actor.attackLimit ? game.getAITargets(id, game.getCardTargets(id, strike)) : [];
      if (!candidates.some(target => scoreBleachAttack(game, id, target) >= 37) || (actor.hp <= 1 && !actor.hand.some(card => card.id === "heal"))) return -Infinity;
    }
    if (actor.characterId === "aizen" && actor.shield >= 2 && !actor.bleach.mirror) return -Infinity;
    if (actor.characterId === "orihime" && target.shield >= 2 && target.hp >= 3) return -Infinity;
    return score + 40;
  }
  if (skill.effect === "bleachMoon") {
    const strike = actor.hand.find(card => card.id === "attack");
    const canStrike = strike && actor.attacksUsed < actor.attackLimit && game.getCardTargets(id, strike).includes(targetId);
    const charge = actor.hand.filter(card => card.id === "focus").length;
    if (actor.energy + charge + Number(canStrike && !actor.roundFlags.damageEnergy) >= game.signatureCost(id) + skill.cost) return score + 16;
    return canStrike && target.hand.length > 0 && actor.energy <= 2 ? score : -Infinity;
  }
  if (skill.effect === "bleachEyepatch") {
    const strike = actor.hand.find(card => card.id === "attack");
    if (actor.hp <= 2 || !strike || actor.attacksUsed >= actor.attackLimit) return -Infinity;
    const candidates = game.getAITargets(id, game.getCardTargets(id, strike));
    const minimum = actor.hp === 3 && !actor.hand.some(card => card.id === "heal") ? 59 : 47;
    if (!candidates.some(target => scoreBleachAttack(game, id, target) >= minimum)) return -Infinity;
  }
  if (skill.effect === "bleachMirror") {
    const threat = attackThreat(game, target, actor);
    if (threat <= 0 || (!actor.bleach.form && (actor.shield >= 2 || (game.legacy05 && !actor.hand.length)))) return -Infinity;
    return 40 + threat * 10;
  }
  if (skill.effect === "bleachFrost") {
    const threatened = game.players.filter(player => player.alive && game.aiIsAlly(id, player.id))
      .map(player => attackThreat(game, target, player) * (player.shield === 0 ? 2 : 1));
    const threat = Math.max(0, ...threatened);
    if (threat <= 0 || actor.bleach.iceFlowers && actor.energy <= 1 && threat <= 4) return -Infinity;
    return 40 + threat * 5;
  }
  if (skill.effect === "bleachPetal") {
    const threat = Math.max(0, ...game.players.filter(enemy => !game.aiIsAlly(id, enemy.id)).map(enemy => attackThreat(game, enemy, target)));
    if (!threat || target.shield >= 2 || actor.energy >= 2 && actor.energy < 4 && target.hp >= 3) return -Infinity;
    return score + threat * 5;
  }
  if (skill.effect === "bleachRework" && availableEquipment(game, target).every(card => game.aiEquipmentValue(card) < 7)) return -Infinity;
  return score;
}

export function getBleachForm(game, id) {
  const player = game.player(id), state = player?.bleach;
  if (!state) return "";
  if (state.iceFlowers) return `冰花 ${state.iceFlowers}`;
  if (player.turnFlags.bleachThaw) return "解冻";
  if (!state.form) return "";
  if (state.form.duration === "nextEnd") return `${state.form.name} · ${state.form.turn === game.turnNumber ? 2 : 1}回合`;
  return state.form.name;
}

export function getBleachStatuses(game, id) {
  const player = game.player(id), state = player?.bleach;
  const statuses = [];
  if (state?.form) {
    const { name, duration, turn } = state.form;
    const end = duration === "nextStart" ? "下个自己的回合开始时结束"
      : duration === "end" || turn < game.turnNumber && game.currentPlayerId === id ? "当前回合结束时解除"
        : "下个自己的回合结束时解除";
    statuses.push({ label: name, text: end, tone: "buff" });
  }
  if (state?.iceFlowers) statuses.push({ label: "冰花", text: `余${state.iceFlowers}枚 · 自己下回合开始时消失`, tone: "buff" });
  if (state?.eyepatch) statuses.push({ label: "眼罩解除", text: "本回合下一张普通突击伤害+1", tone: "buff" });
  if (state?.range) statuses.push({ label: "索敌", text: "下一张普通突击距离+1，至下个自己的回合结束", tone: "buff" });
  if (player?.characterId === "uryu") statuses.push({ label: "灵子箭", text: `${state?.arrows || 0}/2枚`, tone: "buff" });
  if (player?.turnFlags.bleachThaw) statuses.push({ label: "解冻", text: "本回合不能主动使用突击或伤害策略牌", tone: "danger" });
  const names = { moon: "月白", petals: "千本桜", frost: "冰缚", mirror: "镜花水月", rejection: "双天归盾" };
  for (const owner of game.players) {
    if (!owner.alive || !owner.bleach) continue;
    for (const [key, label] of Object.entries(names)) {
      if (owner.bleach[key]?.targetId === id) {
        statuses.push({ label, text: `由${game.nameOf(owner.id)}施加，最迟于其下回合开始时解除`, tone: ["petals", "rejection"].includes(key) ? "buff" : "danger" });
      }
    }
  }
  return statuses;
}
