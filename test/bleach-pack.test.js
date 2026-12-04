import test from "node:test";
import assert from "node:assert/strict";
import { GameEngine } from "../src/engine.js";
import { cardDefinitions } from "../src/data.js";
import * as bleach from "../src/packs/bleach.js";
import { GameSession, restoreSavedMatch } from "../packaging/runtime/persistence.js";

function setup(characterId) {
  const game = new GameEngine({
    modeId: "ranked2v2",
    humanCharacterId: characterId,
    fixedAnchorSeat: 0,
    characterPool: ["naruto", "sakura", "shikamaru"],
    random: () => .4
  }).setup();
  const actor = game.player("p0");
  const enemy = game.player("p1");
  const ally = game.player("p2");
  enemy.characterId = "naruto";
  ally.characterId = "sakura";
  actor.energy = 4;
  return { game, actor, enemy, ally };
}

const card = (id, uid = id) => ({ ...cardDefinitions[id], uid });

function memoryStore() {
  const storage = new Map();
  return {
    getItem: key => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key)
  };
}

function prepareAttack(game, source, target, damage = 1, requiredGuards = 1) {
  game.activeCardContext = { sourceId: source.id, card: card("attack"), targetIds: [target.id] };
  return { sourceId: source.id, targetId: target.id, damage, requiredGuards, origin: "attack" };
}

test("天锁斩月持续到下个自己的回合结束，且不能再次解放", () => {
  const { game, actor } = setup("ichigo");
  assert.deepEqual(bleach.getBleachSignatureTargets(game, actor.id), [actor.id]);
  bleach.useBleachSignature(game, actor.id, actor.id);
  assert.equal(bleach.getBleachActive(game, actor.id).name, "黑色月牙");
  assert.equal(bleach.bleachExtraAttacks(actor), 1);
  assert.equal(bleach.bleachUnlimitedRange(actor), true);
  bleach.handleBleachEvent(game, { type: "turnEnd", playerId: actor.id });
  assert.equal(bleach.bleachExtraAttacks(actor), 1);
  game.turnNumber += 4;
  bleach.handleBleachEvent(game, { type: "turnEnd", playerId: actor.id });
  assert.equal(bleach.bleachExtraAttacks(actor), 0);
  assert.deepEqual(bleach.getBleachSignatureTargets(game, actor.id), []);
});

test("月白加防只触发一次，冻结仍可供白霞罚使用", () => {
  const { game, actor, enemy } = setup("rukia");
  bleach.useBleachActive(game, actor.id, enemy.id);
  game.activeCardContext = { sourceId: actor.id, card: cardDefinitions.attack };
  const attack = { sourceId: actor.id, targetId: enemy.id, damage: 1, requiredGuards: 1, origin: "attack" };
  let effective = attack;
  bleach.offerBleachAttack(game, attack, result => { effective = result; });
  assert.equal(effective.requiredGuards, 2);
  assert.equal(bleach.offerBleachAttack(game, attack, () => assert.fail("月白重复加防")), null);
  assert.deepEqual(bleach.getBleachSignatureTargets(game, actor.id), [enemy.id]);
});

test("双天归盾最多抵消2点即将扣除的体力，随后清除", () => {
  const { game, actor, ally } = setup("orihime");
  bleach.useBleachSignature(game, actor.id, ally.id);
  assert.equal(bleach.reduceBleachHpLoss(game, { targetId: ally.id, amount: 3 }), 1);
  assert.equal(bleach.reduceBleachHpLoss(game, { targetId: ally.id, amount: 2 }), 2);
});

test("石田雨龙每轮从命中和足额防御合计获得一箭", () => {
  const { game, actor, enemy } = setup("uryu");
  bleach.handleBleachEvent(game, { type: "damageApplied", sourceId: actor.id, targetId: enemy.id, ordinaryAttack: true, actualHpLoss: 1 });
  bleach.handleBleachEvent(game, { type: "attackFullyDefended", sourceId: enemy.id, targetId: actor.id, origin: "attack", requiredGuards: 1, paidGuards: 1 });
  assert.equal(actor.bleach.arrows, 1);
  actor.roundFlags = {};
  bleach.handleBleachEvent(game, { type: "attackFullyDefended", sourceId: enemy.id, targetId: actor.id, origin: "signature", requiredGuards: 2, paidGuards: 2 });
  assert.equal(actor.bleach.arrows, 2);
});

test("千本桜将弃置的基础牌计为一次防御，卍解后换成歼景", () => {
  const { game, actor, enemy, ally } = setup("byakuya");
  actor.hand = [card("focus")];
  assert.deepEqual(bleach.getBleachActiveTargets(game, actor.id), [ally.id]);
  bleach.useBleachActive(game, actor.id, ally.id);
  let guardCredit = 0;
  bleach.offerBleachAttack(game, prepareAttack(game, enemy, ally), attack => { guardCredit = attack.bleachPetalGuard; });
  assert.equal(game.pendingChoice.playerId, actor.id);
  game.resolveChoice(actor.id, "focus");
  assert.equal(guardCredit, 1);
  assert.equal(actor.hand.length, 0);
  assert.equal(actor.bleach.petals, undefined);
  bleach.useBleachSignature(game, actor.id, actor.id);
  assert.equal(bleach.getBleachActive(game, actor.id).name, "歼景");
  assert.equal(bleach.getBleachActive(game, actor.id).target, "enemy");
});

test("冰缚降低普通突击伤害，冰花保留到下回合开始", () => {
  const { game, actor, enemy } = setup("hitsugaya");
  enemy.human = true;
  enemy.hand = [card("focus")];
  bleach.useBleachActive(game, actor.id, enemy.id);
  let damage;
  bleach.offerBleachAttack(game, prepareAttack(game, enemy, actor, 2), attack => { damage = attack.damage; });
  assert.equal(game.pendingChoice.playerId, enemy.id);
  game.resolveChoice(enemy.id, "pass");
  assert.equal(damage, 1);
  assert.equal(enemy.hand.length, 1);
  assert.equal(actor.bleach.frost, undefined);
  bleach.useBleachSignature(game, actor.id, actor.id);
  const hit = { sourceId: enemy.id, targetId: actor.id, amount: 2, ordinaryAttack: true };
  assert.equal(bleach.offerBleachDamage(game, { ...hit, ordinaryAttack: false }, () => assert.fail()), null);
  bleach.offerBleachDamage(game, hit, amount => { damage = amount; });
  game.resolveChoice(actor.id, "use");
  assert.equal(damage, 1);
  assert.equal(actor.bleach.iceFlowers, 2);
  bleach.handleBleachEvent(game, { type: "turnStart", playerId: actor.id });
  assert.equal(actor.bleach.iceFlowers, undefined);
});

test("剑八卍解清除眼罩加伤，只在普通突击造成实际伤害后反噬", () => {
  const { game, actor, enemy } = setup("kenpachi");
  actor.hp = 3;
  assert.deepEqual(bleach.getBleachSignatureTargets(game, actor.id), []);
  bleach.useBleachActive(game, actor.id, actor.id);
  assert.equal(actor.hp, 2);
  assert.equal(actor.bleach.eyepatch, true);
  bleach.useBleachSignature(game, actor.id, actor.id);
  assert.equal(actor.bleach.eyepatch, undefined);
  let enhanced;
  const attack = prepareAttack(game, actor, enemy);
  bleach.offerBleachAttack(game, attack, result => { enhanced = result; });
  assert.equal(enhanced.damage, 2);
  assert.equal(enhanced.requiredGuards, 2);
  enhanced.onComplete();
  assert.equal(actor.hp, 2);
  bleach.offerBleachAttack(game, attack, result => { enhanced = result; });
  game.eventHistory.push({ type: "damageApplied", sourceId: actor.id, targetId: enemy.id, cardUid: "attack", actualHpLoss: 1 });
  enhanced.onComplete();
  assert.equal(actor.hp, 1);
  bleach.handleBleachEvent(game, { type: "turnEnd", playerId: actor.id });
  assert.deepEqual(bleach.getBleachSignatureTargets(game, actor.id), []);
});

test("红姬改造付出手牌填空槽，解放后可以净化满体力队友", () => {
  const { game, actor, ally } = setup("urahara");
  ally.hp = ally.maxHp;
  ally.poison = 2;
  actor.hand = [card("focus")];
  game.discard = [card("armor")];
  assert.ok(bleach.getBleachActiveTargets(game, actor.id).includes(ally.id));
  bleach.useBleachActive(game, actor.id, ally.id);
  assert.equal(actor.energy, 3);
  assert.equal(game.pendingDiscard.playerId, actor.id);
  game.confirmDiscard(actor.id, ["focus"]);
  game.resolveChoice(actor.id, "armor");
  assert.equal(ally.equipment.armor.uid, "armor");
  assert.ok(!game.discard.some(item => item.uid === "armor"));
  assert.equal(actor.hand.length, 0);
  bleach.useBleachSignature(game, actor.id, ally.id);
  game.resolveChoice(actor.id, "poison");
  assert.equal(ally.poison, 1);
  assert.equal(ally.hp, ally.maxHp);
  assert.equal(bleach.getBleachActive(game, actor.id).name, "重构");
});

test("崩玉解放令镜花水月免费取消突击，不生成成功结算事件", () => {
  const { game, actor, enemy } = setup("aizen");
  actor.hand = [];
  bleach.useBleachActive(game, actor.id, enemy.id);
  bleach.useBleachSignature(game, actor.id, actor.id);
  assert.equal(actor.shield, 2);
  let completed = 0;
  const attack = prepareAttack(game, enemy, actor);
  bleach.offerBleachAttack(game, { ...attack, onComplete: () => { completed += 1; } }, () => assert.fail("已取消的攻击仍然结算"));
  game.resolveChoice(actor.id, "use");
  assert.equal(completed, 1);
  assert.equal(actor.bleach.mirror, undefined);
  const terminalEvents = game.eventHistory.filter(event => ["cardCancelled", "cardResolved"].includes(event.type));
  assert.equal(terminalEvents.length, 1);
  assert.equal(terminalEvents[0].type, "cardCancelled");
  assert.deepEqual(bleach.getBleachSignatureTargets(game, actor.id), []);
});

test("乌尔奇奥拉只在存活时从每轮首次2点实际伤害获得能量", () => {
  const { game, actor, enemy } = setup("ulquiorra");
  actor.energy = 0;
  actor.hp = 2;
  const damage = { type: "damageApplied", sourceId: enemy.id, targetId: actor.id, actualHpLoss: 2 };
  bleach.handleBleachEvent(game, { ...damage, actualHpLoss: 1 });
  assert.equal(actor.energy, 0);
  bleach.handleBleachEvent(game, damage);
  bleach.handleBleachEvent(game, damage);
  assert.equal(actor.energy, 1);
  bleach.useBleachSignature(game, actor.id, actor.id);
  assert.equal(actor.shield, 1);
  assert.equal(bleach.getBleachActive(game, actor.id).name, "黑虚闪");
  bleach.handleBleachEvent(game, { type: "playerEliminated", playerId: actor.id });
  assert.deepEqual(actor.bleach, {});
});

test("织姬只在队友消耗她的护盾点抵挡伤害时获得能量", () => {
  const { game, actor, ally } = setup("orihime");
  ally.shield = 1;
  bleach.useBleachActive(game, actor.id, ally.id);
  assert.equal(actor.energy, 3);
  assert.equal(ally.shield, 2);
  const absorb = { type: "shieldAbsorbed", targetId: ally.id, amount: 1 };
  bleach.handleBleachEvent(game, absorb);
  assert.equal(actor.energy, 3);
  bleach.handleBleachEvent(game, absorb);
  assert.equal(actor.energy, 4);
  assert.equal(actor.bleach.shieldPositions[ally.id].length, 0);
});

test("白哉的援护能在队友没有防御牌时独立完成响应", () => {
  const { game, actor, enemy, ally } = setup("byakuya");
  actor.hand = [card("focus")];
  enemy.hand = [card("attack")];
  ally.hand = [];
  const before = ally.hp;
  assert.equal(game.useActiveSkill(actor.id, ally.id).ok, true);
  game.currentPlayerId = enemy.id;
  assert.equal(game.playCard(enemy.id, "attack", ally.id).ok, true);
  assert.equal(game.pendingChoice.playerId, actor.id);
  assert.equal(game.resolveChoice(actor.id, "focus").ok, true);
  assert.equal(ally.hp, before);
  assert.equal(game.pendingResponse, null);
  const defenses = game.eventHistory.filter(event => event.type === "attackFullyDefended");
  assert.equal(defenses.length, 1);
  assert.equal(defenses[0].paidGuards, 1);
});

test("露琪亚卍解使用独立响应并进入解冻，仍可使用恢复与装备", () => {
  const { game, actor, enemy } = setup("rukia");
  actor.hand = ["focus", "attack", "adapt", "energy_collapse", "heal", "armor"].map(id => card(id));
  actor.hp = 2;
  enemy.hand = [card("guard", "guard-a"), card("guard", "guard-b")];
  enemy.human = true;
  assert.equal(game.useActiveSkill(actor.id, enemy.id).ok, true);
  assert.equal(game.playCard(actor.id, "focus", actor.id).ok, true);
  assert.equal(game.useSignature(actor.id, enemy.id).ok, true);
  assert.equal(game.pendingResponse?.required, 2);
  assert.equal(actor.turnFlags.bleachThaw, undefined);
  game.respond(true);
  assert.equal(actor.turnFlags.bleachThaw, true);
  for (const id of ["attack", "adapt", "energy_collapse"]) assert.equal(game.playCard(actor.id, id, enemy.id).ok, false);
  assert.equal(game.playCard(actor.id, "heal", actor.id).ok, true);
  assert.equal(game.playCard(actor.id, "armor", actor.id).ok, true);
});

test("确定性恢复天锁斩月以及解放后的动态招式和突击上限", () => {
  const store = memoryStore();
  const session = new GameSession({
    config: { modeId: "ranked2v2", humanCharacterId: "ichigo", fixedAnchorSeat: 0 },
    seed: 837,
    storage: store
  });
  assert.equal(session.execute("gainEnergy", "p0", 3), 3);
  assert.equal(session.execute("useSignature", "p0", "p0").ok, true);
  const restored = restoreSavedMatch(store).session.engine;
  assert.equal(restored.player("p0").characterId, "ichigo");
  assert.equal(restored.player("p0").energy, 0);
  assert.equal(restored.player("p0").attackLimit, 2);
  assert.equal(restored.activeSkillOf("p0").name, "黑色月牙");
  assert.match(bleach.getBleachForm(restored, "p0"), /天锁斩月/);
});

test("重构的未决选项能在恢复后选择，卍解费用只扣一次", () => {
  const store = memoryStore();
  const session = new GameSession({
    config: { modeId: "ranked2v2", humanCharacterId: "urahara", fixedAnchorSeat: 0 },
    seed: 4321,
    storage: store
  });
  session.execute("applyPoison", "p2", 2);
  session.execute("gainEnergy", "p0", 3);
  assert.equal(session.execute("useSignature", "p0", "p2").pending, true);
  const original = session.engine.pendingChoice;
  const { session: restored } = restoreSavedMatch(store);
  assert.deepEqual(restored.engine.pendingChoice, original);
  assert.equal(restored.engine.player("p0").energy, 0);
  assert.equal(restored.execute("resolveChoice", "p0", "poison").ok, true);
  assert.equal(restored.engine.player("p2").poison, 1);
  assert.equal(restored.engine.pendingChoice, null);
  assert.equal(restored.engine.activeSkillOf("p0").name, "重构");
});
