import { getBleachForm, getBleachStatuses } from "./packs/bleach.js";

function publicRole(game, viewerId, player) {
  return viewerId === player.id || game.mode.id !== "classic8" || player.revealed || !player.alive
    ? game.roleOf(player)
    : null;
}

export function getBattleOverview(game, viewerId) {
  return [...game.players].sort((a, b) => a.seat - b.seat).map(player => {
    const role = publicRole(game, viewerId, player);
    const demon = game.getVisibleDemonSlayerState(viewerId, player.id);
    const form = getBleachForm(game, player.id);
    const statuses = [];
    if (player.alive) {
      if (player.dying) statuses.push("重伤");
      if (player.shield) statuses.push(`护盾 ${player.shield}`);
      if (player.poison) statuses.push(`毒素 ${player.poison}`);
      if (player.frozenDraw) statuses.push(`少摸 ${player.frozenDraw}`);
      if (player.energyLocked) statuses.push("能量封锁");
      if (player.signatureLocked) statuses.push("招牌技封存");
      if (player.contractHpLoss) statuses.push("爆发契约");
      if (player.skipOffense) statuses.push("出牌受限");
      if (player.turnFlags.landlordPress) statuses.push("地主攻势");
      if (player.byakugoMode) statuses.push("百豪之术");
      if (player.sageMarks) statuses.push(`仙术印 ${player.sageMarks}`);
      if (demon.breathReady) statuses.push("呼吸态");
      if (demon.bloodFlame) statuses.push("爆血印");
      if (demon.scentMarkedBy) statuses.push("破绽");
      if (demon.compassMarkedBy) statuses.push("罗针锁定");
      if (demon.bloodMarkedBy) statuses.push("血印");
      if (demon.stillWaterGuardOwnerId || demon.deadCalmOwnerId || demon.flameGuardOwnerId || demon.nezukoAidOwnerId) statuses.push("受守护");
      if (form) statuses.push(form);
      for (const { label, text } of getBleachStatuses(game, player.id)) {
        if (!form?.startsWith(label)) statuses.push(label === "灵子箭" ? `${label} ${text}` : label);
      }
      if (player.equipment.armor?.id === "armor" && player.armorReady) statuses.push("防具减伤可用");
      if (player.plots.length) statuses.push(`伏笔 ${player.plots.length}`);
    }
    return {
      id: player.id,
      seat: player.seat,
      name: game.nameOf(player),
      own: player.id === viewerId,
      role: role?.name || "身份未公开",
      camp: role?.camp ?? null,
      alive: player.alive,
      acting: player.alive && game.currentPlayerId === player.id,
      hp: player.hp,
      maxHp: player.maxHp,
      energy: player.energy,
      maxEnergy: player.maxEnergy,
      handCount: player.hand.length,
      shield: player.shield,
      armorReady: Boolean(player.armorReady && player.equipment.armor?.id === "armor"),
      equipment: Object.values(player.equipment).filter(Boolean).map(card => card.name),
      statuses
    };
  });
}

function actionBlock(game, player) {
  if (!player?.alive) return "角色已退场";
  if (game.winner) return "对局已结束";
  if (game.pendingDiscard) return "等待弃牌结算";
  if (game.pendingChoice || game.pendingResponse) return "等待响应或选择结算";
  if (game.currentPlayerId !== player.id) return "等待自己的回合";
  if (!game.canAct(player.id)) return "当前不在出牌阶段";
  return "";
}

export function getSkillAvailability(game, playerId, kind) {
  const player = game.player(playerId);
  const active = kind === "active";
  const stance = kind === "stance";
  const definition = active ? game.activeSkillOf(playerId) : game.characterOf(player)?.signature;
  const name = stance ? "攻守切换" : definition?.name;
  const cost = stance ? 1 : active ? (definition?.cost || 0) : game.signatureCost(playerId);
  const result = (state, reason, targets = []) => ({ state, name, cost, reason, targets });
  if (!name || (stance && player?.roleId !== "landlord")) return result("blocked", "此角色没有该技能");
  const block = actionBlock(game, player);
  if (block) return result("blocked", block);
  if ((active && player.turnFlags.activeUsed) || (stance && player.turnFlags.landlordStanceUsed)) return result("blocked", "本回合已用");
  if (!active && !stance && player.signatureLocked > 0) return result("blocked", "招牌技封存");
  if (player.energy < cost) return result("blocked", `还需${cost - player.energy}点能量`);

  // These two skills inspect whether an opponent has a non-response card.
  // Opening the assistant must never turn that check into a hand reveal.
  if (!stance && ["flowerSeizure", "tsukuyomi"].includes(definition.effect)) {
    const marked = definition.effect === "tsukuyomi" ? player.plots.filter(plot => plot.isFalse).map(plot => plot.targetId) : null;
    const possible = game.players.some(target => target.alive && target.id !== playerId && target.hand.length > 0 && (marked
      ? marked.includes(target.id)
      : game.distance(playerId, target.id) <= 2 && (game.mode.id === "classic8" || !game.isAlly(playerId, target.id))));
    return possible ? result("uncertain", "需选择后确认") : result("blocked", "暂无合法目标");
  }

  const targets = stance ? game.getLandlordStances(playerId) : active ? game.getActiveSkillTargets(playerId) : game.getSignatureTargets(playerId);
  return targets.length ? result("ready", "可发动", targets) : result("blocked", stance ? "护盾已满且暂无可用突击" : "暂无合法目标或未满足技能条件");
}

function knownRelationship(viewer, target) {
  if (viewer.id === target.id) return "ally";
  if (!target.camp) return "unknown";
  return viewer.camp === target.camp && viewer.camp !== "lone" ? "ally" : "enemy";
}

function cardAdviceTargets(game, player, card) {
  if (card.responseOnly || (player.skipOffense && card.type === "strategy")) return [];
  if (card.id === "overdrive" && player.turnFlags.overdriveUsed) return [];
  const noAttack = player.skipOffense || player.attacksUsed >= player.attackLimit;
  if (card.id === "attack" && noAttack) return [];
  return game.getCardTargets(player.id, card).filter(id => card.id !== "adapt" || !noAttack || id === player.id);
}

function responseAdvice(game, player, viewer, rows) {
  const response = game.pendingResponse;
  const choice = game.pendingChoice;
  if (response?.targetId === player.id) {
    let useCard, reason;
    if (["guard", "fleshWhipGuard"].includes(response.type)) {
      const damage = response.damage ?? 1;
      useCard = damage > player.shield;
      reason = useCard ? `当前需${response.required}张防御，现有护盾不足以挡住这次伤害。` : "现有护盾足以抵挡这次伤害，可以保留手牌。";
    } else if (response.type === "counter") {
      useCard = true;
      reason = response.hidden ? "反制可以阻止这张未知伏笔生效。" : `反制可以阻止【${response.cardName}】对你的效果。`;
    } else if (["intervene", "interveneStrategy"].includes(response.type)) {
      const target = rows.get(response.originalTargetId);
      const damage = response.declaredDamage;
      const friendly = target && knownRelationship(viewer, target) === "ally";
      const threatened = friendly && damage - target.shield - Number(target.armorReady) >= target.hp;
      const canBear = Number.isFinite(damage) && player.hp + player.shield + Number(viewer.armorReady) >= damage + 2;
      useCard = Boolean(threatened && canBear);
      if (useCard) reason = `${target.name}可能因这次攻击陷入重伤，你有更多余量承担基础伤害。`;
      else if (threatened) reason = "按基础伤害估算，介入可能让你陷入重伤。";
      else if (friendly && Number.isFinite(damage)) reason = `${target.name}的体力与防护足以承担基础伤害，可以保留介入。`;
      else reason = "介入会把效果转给你。当前缺少足够信息判断是否值得承担。";
    }
    return reason ? { kind: "response", useCard, label: useCard ? "建议响应" : "建议保留手牌", reason } : null;
  }
  if (choice?.playerId !== player.id) return null;
  if (choice.decision?.kind === "rescue") {
    const target = rows.get(choice.decision.targetId);
    const helpful = target && knownRelationship(viewer, target) === "ally";
    const option = helpful && choice.options.find(item => item.value !== "pass");
    if (!option) return null;
    return { kind: "choice", promptId: choice.id, choiceValue: option.value, targetId: target.id, label: option.label, reason: `救援可为${target.name}回复1点体力。` };
  }
  if (choice.decision?.kind === "massResponse") {
    const preferred = player.shield > 0 ? ["take"] : ["respond", "counter"];
    const option = preferred.map(value => choice.options.find(item => item.value === value)).find(Boolean);
    if (option) return { kind: "choice", promptId: choice.id, choiceValue: option.value, label: option.label, reason: player.shield > 0 ? "护盾可吸收这次策略伤害，可以保留手牌。" : "这个选项可免除对你的1点策略伤害。" };
  }
  return null;
}

const helpfulActives = new Set(["medicine", "allBlueKitchen", "oceanGuard", "bleachShield", "bleachReconstruct", "stillWaterGuard", "flameGuard", "protectiveInstinct"]);
const assaultActives = new Set(["bleachGetsuga", "bleachBlackGetsuga", "bleachSwordCircle", "bleachCero", "bleachBlackCero", "bleachBow", "boarRush"]);

export function getBattleAdvice(game, playerId) {
  const player = game.player(playerId);
  if (!player?.alive || game.winner) return null;
  const rows = new Map(getBattleOverview(game, playerId).map(row => [row.id, row]));
  const viewer = rows.get(playerId);
  if (game.pendingResponse || game.pendingChoice) return responseAdvice(game, player, viewer, rows);
  if (actionBlock(game, player)) return null;

  let best = null;
  let bestScore = 0;
  let legalActions = 0;
  const offer = (score, recommendation) => {
    if (score > bestScore) { bestScore = score; best = recommendation; }
  };
  const playable = player.hand.map(card => ({ card, targets: cardAdviceTargets(game, player, card) }));
  const canAttack = playable.some(({ card, targets }) => ["attack", "adapt"].includes(card.id) && targets.some(id => id !== playerId && knownRelationship(viewer, rows.get(id)) !== "ally"));
  for (const { card, targets } of playable) {
    legalActions += targets.length;
    for (const targetId of targets) {
      const target = rows.get(targetId);
      const relation = knownRelationship(viewer, target);
      let score = 0, reason;
      if (card.id === "heal" && relation === "ally") {
        score = target.hp <= 2 ? (target.own ? 125 : 96) : 51;
        reason = `${target.name}当前只有${target.hp}/${target.maxHp}点体力，恢复可提高存活机会。`;
      } else if (["attack", "adapt"].includes(card.id) && !target.own && relation !== "ally") {
        const damage = previewStrike(game, player, game.player(targetId), card).loss;
        score = (damage >= target.hp ? 90 : damage > 0 ? 55 : 24) - target.handCount * 2 - (relation === "unknown" ? 24 : 0);
        reason = `${target.name}在攻击范围内，手牌${target.handCount}张${target.shield ? `，护盾${target.shield}点` : ""}${target.armorReady ? "，防具可用" : ""}。对方可能防御。${relation === "unknown" ? "该目标身份未公开。" : ""}`;
      } else if (card.id === "focus" || (card.id === "adapt" && target.own)) {
        score = player.energy < player.maxEnergy ? 63 : card.id === "focus" ? 30 : 0;
        reason = `目前能量${player.energy}/${player.maxEnergy}，${card.id === "adapt" ? "应变化为蓄能可补充资源。" : "蓄能可以补充能量并摸牌。"}`;
      } else if (card.id === "overdrive" && canAttack && !player.turnFlags.nextAttackBonus) {
        score = 74;
        reason = "你还有可用的突击，可以先提高下一次攻击伤害。";
      } else if (card.type === "equipment") {
        const equipped = player.equipment[card.slot];
        score = !equipped ? 58 : game.aiEquipmentValue(card) >= game.aiEquipmentValue(equipped) + 3 ? 47 : 0;
        reason = equipped ? `可替换【${equipped.name}】，提升装备收益。` : "对应的装备槽为空，装上后能持续获得效果。";
      } else if (card.id === "energy_collapse" && relation === "enemy") {
        score = target.energy < 2 ? 65 - target.shield * 10 : 49;
        reason = target.energy < 2 ? `${target.name}能量不足2点，只能承受策略伤害。` : `可迫使${target.name}消耗能量或承受伤害。`;
      }
      offer(score, { kind: "card", cardUid: card.uid, targetId, label: `使用【${card.name}】${target.own ? "" : ` → ${target.name}`}`, reason });
    }
  }

  for (const kind of ["active", "signature", "stance"]) {
    const skill = getSkillAvailability(game, playerId, kind);
    if (skill.state === "uncertain") { legalActions += 1; continue; }
    if (skill.state !== "ready") continue;
    legalActions += skill.targets.length;
    if (kind === "stance") {
      const press = skill.targets.includes("attack") && canAttack;
      if (press || skill.targets.includes("defend")) offer(press ? 71 : player.hp <= 2 ? 82 : 38, { kind, label: "发动「攻守切换」", reason: press ? "选进攻可让下一次普通突击多要求1张防御。" : "选防守可立即补1点护盾。" });
      continue;
    }
    const definition = kind === "active" ? game.activeSkillOf(playerId) : game.characterOf(player).signature;
    const costsHp = definition.effect === "flamePillar" || definition.effect === "colossal";
    if (costsHp && player.hp <= 1) continue;
    if (kind === "signature" && player.characterId === "kenpachi" && (player.hp <= 1 || !canAttack)) continue;
    for (const targetId of skill.targets) {
      const target = rows.get(targetId);
      const relation = knownRelationship(viewer, target);
      let score = 0, reason;
      if (relation === "ally" && (helpfulActives.has(definition.effect) || definition.target === "ally")) {
        score = target.hp <= 2 ? 83 - target.shield * 3 : target.hp < target.maxHp ? 57 : 38;
        reason = `${target.name}有${target.hp}/${target.maxHp}点体力，当前可对其使用这个支援技能。`;
      } else if (relation === "enemy" && definition.target === "enemy") {
        score = (kind === "signature" ? 79 : assaultActives.has(definition.effect) ? 66 : 53) - target.shield * 5 - target.handCount;
        reason = `${target.name}是可选目标，有${target.hp}点体力和${target.shield}点护盾。`;
      } else if (target.own && definition.target === "self" && kind === "signature" && (player.characterId !== "ichigo" || canAttack)) {
        score = 77;
        reason = `现在有足够能量发动「${skill.name}」，可利用这回合的技能效果。`;
      } else if (target.own && canAttack && ["shadowClone", "threeSwordStyle", "bleachEyepatch"].includes(definition.effect) && player.hp > 2) {
        score = 76;
        reason = "后续有可用突击，先准备技能能增强这一轮的行动。";
      }
      if (reason && costsHp) reason += " 发动后自己会失去1点体力。";
      offer(score, { kind, targetId, label: `发动「${skill.name}」${target.own ? "" : ` → ${target.name}`}`, reason });
    }
  }
  if (best) return best;
  if (!legalActions) return { kind: "end", label: "结束回合", reason: "当前没有可以主动使用的牌或技能。" };
  return null;
}

// An unopposed attack, before optional skills, cards, secret plots or redirection.
export function previewStrike(game, source, target, card) {
  const ordinary = card?.id === "attack";
  if (!ordinary && card?.id !== "adapt") return null;
  const f = source.turnFlags, id = target.id, hero = source.characterId;
  const pressure = hero === "sanji" && f.supportCounter;
  const pursuit = hero === "sasuke" && source.swapMarkedId === id;
  const resonance = hero === "jiraiya" && source.sageResonance;
  const berserk = ordinary && hero === "kenpachi" && source.bleach?.form;
  const distant = game.distance(source.id, id) > game.attackRange(source.id);
  const guards = 1 + (f.nextAttackRequiredGuard || 0) + [
    pursuit, pressure, hero === "itachi" && source.plots.some(p => p.isFalse && p.targetId === id),
    ordinary && f.landlordPress, berserk,
    ordinary && source.bleach?.moon?.targetId === id && source.bleach.moon.press,
    ordinary && hero === "tanjiro" && source.scentTargetId === id,
    ordinary && hero === "akaza" && source.compassTargetId === id && !f.compassPressureUsed,
    ordinary && hero === "inosuke" && source.rageTargetId === id,
    ordinary && hero === "zenitsu" && source.breathReady && distant
  ].filter(Boolean).length;
  const damage = 1 + [f.nextAttackBonus, resonance, berserk, ordinary && source.bleach?.eyepatch,
    hero === "shikamaru" && f.shadowNeckTarget === id,
    hero === "gaara" && target.sandMarkedBy === source.id].filter(Boolean).length;
  const piercing = source.equipment.weapon?.id === "piercer" || f.ignoreArmorTarget === id ||
    f.nextAttackIgnoreArmor || resonance || pursuit || pressure || (hero === "sanji" && !source.equipment.weapon)
    || (hero === "jinbe" && source.shield > 0) || (hero === "hinata" && source.scoutedTargetId === id)
    || (ordinary && hero === "giyu" && source.breathReady && distant);
  const armor = target.equipment.armor?.id;
  const reduced = Number(!piercing && armor === "armor" && target.armorReady)
    + Number(Boolean(target.stillWaterGuard))
    + Number(target.characterId === "franky" && !armor && !target.roundFlags.frankySteel);
  const afterArmor = Math.max(0, Math.min(armor === "limit_shield" ? 1 : damage, damage - reduced));
  const absorbed = Math.min(target.shield, afterArmor);
  const rejection = game.players.some(p => p.alive && p.bleach?.rejection?.targetId === id);
  if (ordinary && target.deadCalm) return { guards: 0, damage, absorbed: 0, loss: 0, distance: game.distance(source.id, id), cancelled: true };
  const loss = Math.max(0, afterArmor - absorbed - (rejection ? 2 : 0));
  return { guards, damage, absorbed, loss, distance: game.distance(source.id, id) };
}

export function sortedHand(hand) {
  const order = ["basic", "strategy", "equipment"];
  return [...hand].sort((a,b) => order.indexOf(a.type) - order.indexOf(b.type) || a.id.localeCompare(b.id));
}
