import assert from "node:assert/strict";
import test from "node:test";
import * as auctionRules from "../src/data.js";
import { GameEngine } from "../src/engine.js";
import { GameSession, restoreSavedMatch } from "../packaging/runtime/persistence.js";

const { cardDefinitions, getCharacter } = auctionRules;
const characterIds = ["yuji", "kakashi", "naruto"];
const setup = (landlordSeat = 0, bid = 2) => ({
  modeId: "landlord1v2", humanCharacterId: characterIds[0],
  landlord: { characterIds, landlordSeat, bid }
});
const match = (seat, bid) => new GameEngine({ ...setup(seat, bid), random: () => .49 }).setup();
const card = (id, uid = id) => ({ ...cardDefinitions[id], uid });

test("公开叫分按起叫席轮转，跳过或加价，叫3分立即结束", () => {
  const auction = auctionRules.createLandlordAuction("yuji", () => .4);
  assert.equal(new Set(auction.characterIds).size, 3);
  assert.equal(auction.currentSeat, 1);
  assert.equal(auctionRules.submitLandlordBid(auction, 1), true);
  assert.equal(auctionRules.submitLandlordBid(auction, 1), false);
  assert.equal(auction.currentSeat, 2);
  assert.equal(auctionRules.submitLandlordBid(auction, 0), true);
  assert.equal(auction.currentSeat, 0);
  assert.equal(auctionRules.submitLandlordBid(auction, 2), true);
  assert.deepEqual(auction.result, { characterIds: auction.characterIds, landlordSeat: 0, bid: 2 });

  for (const [roll, seat] of [[.1, 0], [.4, 1], [.8, 2]]) {
    const early = auctionRules.createLandlordAuction("yuji", () => roll);
    assert.equal(auctionRules.submitLandlordBid(early, 3), true);
    assert.equal(early.result.landlordSeat, seat);
    assert.equal(early.bidLog.length, 1);
    assert.equal(auctionRules.submitLandlordBid(early, 0), false);
    const passed = auctionRules.createLandlordAuction("yuji", () => roll);
    for (let i = 0; i < 3; i++) assert.equal(auctionRules.submitLandlordBid(passed, 0), true);
    assert.deepEqual(passed.result, { characterIds: passed.characterIds, landlordSeat: seat, bid: 2 });
  }
});

test("AI 根据选将预览决定最高叫分，并按概率过牌", () => {
  const preview = (id, highBid) => ({ characterIds: [id, "yuji", "kakashi"], currentSeat: 0, highBid, result: null });
  assert.equal(auctionRules.chooseLandlordAiBid(preview("inosuke", 2), () => .25), 3);
  assert.equal(auctionRules.chooseLandlordAiBid(preview("inosuke", 1), () => .249), 0);
  assert.equal(auctionRules.chooseLandlordAiBid(preview("jinbe", 1), () => .6), 2);
  assert.equal(auctionRules.chooseLandlordAiBid(preview("nami", 1), () => .6), 0);
});

test("三种地主座位与三档报价都正确初始化80张牌、体力及先手", () => {
  for (const seat of [0, 1, 2]) for (const bid of [1, 2, 3]) {
    const game = match(seat, bid);
    assert.equal(game.mode.id, "landlord1v2");
    assert.deepEqual(game.players.map(player => player.characterId), characterIds);
    assert.equal(game.currentPlayerId, `p${seat}`);
    assert.deepEqual(game.turnQueue, [`p${(seat + 1) % 3}`, `p${(seat + 2) % 3}`]);
    assert.equal(game.deck.length + game.players.reduce((sum, player) => sum + player.hand.length, 0), 80);
    for (const player of game.players) {
      const character = getCharacter(player.characterId);
      const isLandlord = player.seat === seat;
      assert.equal(player.roleId, isLandlord ? "landlord" : "coalition");
      assert.equal(player.revealed, true);
      assert.equal(player.hp, character.hp + Number(isLandlord));
      assert.equal(player.maxHp, player.hp);
      assert.equal(game.handLimit(player.id), character.handLimit);
      assert.equal(player.hand.length, character.handLimit + (isLandlord ? 5 - bid : 0));
    }
    assert.equal(game.distance("p0", "p2"), 1);
    const [a, b] = game.players.filter(player => player.roleId === "coalition");
    assert.equal(game.isAlly(a.id, b.id), true);
    assert.equal(game.aiIsAlly(a.id, `p${seat}`), false);
  }
});

test("一名联军退场仍可继续，两人退场才判地主获胜", () => {
  const game = match(0, 2);
  game.eliminate("p1", "p0");
  assert.equal(game.winner, null);
  game.eliminate("p2", "p0");
  assert.equal(game.winner?.camp, "landlord");
  assert.equal(game.humanWon(), true);
});

test("地主退场即判联军获胜并清除遗留响应", () => {
  const game = match(1, 2);
  game.pendingResponse = { type: "guard" };
  game.eliminate("p1", "p0");
  assert.equal(game.winner?.camp, "coalition");
  assert.equal(game.pendingResponse, null);
  assert.equal(game.humanWon(), true);
});

test("攻守切换在确认后扣能量与计次，取消仍能重新发动", () => {
  const game = match(0, 2), player = game.player("p0");
  player.hand = [card("guard")];
  assert.equal(player.energy, 1);
  assert.deepEqual(game.getLandlordStances(player.id), ["defend"]);
  assert.equal(game.useLandlordStance(player.id).pending, true);
  assert.equal(player.energy, 1);
  assert.equal(game.resolveChoice(player.id, "pass").ok, true);
  assert.equal(player.energy, 1);
  assert.equal(game.useLandlordStance(player.id).pending, true);
  assert.equal(game.resolveChoice(player.id, "defend").ok, true);
  assert.equal(player.energy, 0);
  assert.equal(player.shield, 1);
  player.energy = 1;
  assert.equal(game.useLandlordStance(player.id).ok, false);
  assert.equal(game.useLandlordStance("p1").ok, false);
  assert.equal(player.energy, 1);
});

test("地主选择进攻需有合法突击，防守需有未满的护盾", () => {
  const game = match(0, 2), player = game.player("p0");
  player.shield = 3;
  player.hand = [card("attack")];
  assert.deepEqual(game.getLandlordStances(player.id), ["attack"]);
  player.attacksUsed = player.attackLimit;
  assert.deepEqual(game.getLandlordStances(player.id), []);
  assert.equal(game.useLandlordStance(player.id).ok, false);
  assert.equal(player.energy, 1);
});

test("地主AI优先发动招牌技，低血量敌人有牌时选择攻势", () => {
  const game = match(0, 2), player = game.player("p0"), enemy = game.player("p1");
  player.human = false;
  player.hand = [card("attack")];
  player.energy = game.signatureCost(player.id);
  player.turnFlags.activeUsed = true;
  enemy.hp = 2;
  enemy.hand = [card("guard")];
  game.player("p2").hand = [];
  assert.equal(game.aiStep(player.id).acted, true);
  assert.equal(game.telemetry.signatureUses, 1);
  assert.equal(Boolean(player.turnFlags.landlordStanceUsed), false);

  const press = match(0, 2), solo = press.player("p0");
  solo.human = false;
  solo.hand = [card("attack")];
  solo.turnFlags.activeUsed = true;
  press.player("p1").hp = 2;
  press.player("p1").hand = [card("guard")];
  assert.equal(press.aiStep(solo.id).acted, true);
  assert.equal(solo.turnFlags.landlordPress, true);
  assert.equal(solo.shield, 0);
});

test("地主AI依据公开威胁选择守势，无威胁时保留能量", () => {
  const game = match(0, 2), player = game.player("p0");
  player.human = false;
  player.hand = [];
  game.player("p1").hand = [];
  game.player("p2").hand = [];
  assert.equal(game.useLandlordStance(player.id).ok, false);
  assert.equal(player.energy, 1);
  game.player("p1").hand = [card("heal")];
  assert.equal(game.useLandlordStance(player.id).ok, true);
  assert.equal(player.energy, 0);
  assert.equal(player.shield, 1);
});

test("进攻击中结算前随强制介入转移，加成只需额外一张防御", () => {
  const game = match(0, 2), attacker = game.player("p0"), original = game.player("p1"), replacement = game.player("p2");
  attacker.hand = [card("attack")];
  original.hand = [];
  replacement.human = true;
  replacement.hand = [card("intervene"), card("guard", "guard-1"), card("guard", "guard-2")];
  game.useLandlordStance(attacker.id);
  game.resolveChoice(attacker.id, "attack");
  game.playCard(attacker.id, "attack", original.id);
  assert.equal(game.pendingResponse?.type, "intervene");
  game.respond(true);
  assert.equal(game.pendingResponse?.targetId, replacement.id);
  assert.equal(game.pendingResponse?.required, 2);
  game.respond(true);
  assert.equal(original.hp, original.maxHp);
  assert.equal(replacement.hp, replacement.maxHp);
  assert.equal(Boolean(attacker.turnFlags.landlordPress), false);
});

test("地主保留的进攻加成在回合结束时清除", () => {
  const game = match(0, 2), player = game.player("p0");
  player.hand = [card("attack")];
  game.useLandlordStance(player.id);
  game.resolveChoice(player.id, "attack");
  assert.equal(player.turnFlags.landlordPress, true);
  game.endTurn(player.id);
  assert.equal(Boolean(player.turnFlags.landlordPress), false);
});

test("schema 2 保留地主阵容与尚未确认的攻守选择", () => {
  const values = new Map();
  const storage = { setItem: (key, value) => values.set(key, value), getItem: key => values.get(key), removeItem: key => values.delete(key) };
  const session = new GameSession({ config: setup(0, 3), seed: 829, storage });
  assert.equal(session.execute("useLandlordStance", "p0").pending, true);
  const restored = restoreSavedMatch(storage).session;
  assert.deepEqual(restored.config.landlord, setup(0, 3).landlord);
  assert.equal(restored.engine.pendingChoice?.title, "攻守切换");
  assert.equal(restored.engine.player("p0").energy, 1);
  assert.equal(restored.execute("resolveChoice", "p0", "defend").ok, true);
  const recovered = restoreSavedMatch(storage).session;
  assert.equal(recovered.engine.player("p0").energy, 0);
  assert.equal(recovered.engine.player("p0").shield, 1);
  assert.equal(recovered.engine.player("p0").turnFlags.landlordStanceUsed, true);
});
