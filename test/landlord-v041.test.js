import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { cardDefinitions } from "../src/data.js";
import { GameEngine } from "../src/engine.js";

const card = (id, uid = id) => ({ ...cardDefinitions[id], uid });
const match = (landlordBuffs = { extraDraw: true, extraAttack: true }, characterIds = ["yuji", "kakashi", "hinata"]) => new GameEngine({
  modeId: "landlord1v2",
  humanCharacterId: characterIds[0],
  landlord: { characterIds, landlordSeat: 0, bid: 2 },
  landlordBuffs,
  random: () => .49
}).setup();

test("地主首回合可正常突击两次，应变化突击计入上限", () => {
  const game = match(), landlord = game.player("p0");
  landlord.hand = [card("attack", "slash-1"), card("adapt"), card("attack", "slash-3")];
  game.player("p1").hand = [];
  game.player("p2").hand = [];
  assert.equal(landlord.attackLimit, 2);
  assert.equal(game.playCard("p0", "slash-1", "p1").ok, true);
  assert.equal(game.playCard("p0", "adapt", "p2").pending, true);
  assert.equal(game.resolveChoice("p0", "attack").ok, true);
  assert.equal(landlord.attacksUsed, 2);
  assert.equal(game.playCard("p0", "slash-3", "p1").ok, false);
  assert.ok(landlord.hand.some(item => item.uid === "slash-3"));
});

test("四组实验保持首轮只摸一张，分别应用追加摸牌和突击", () => {
  for (const [extraDraw, extraAttack, attackLimit, laterDraw] of [
    [false, false, 1, 2], [true, false, 1, 3],
    [false, true, 2, 2], [true, true, 2, 3]
  ]) {
    const game = match({ extraDraw, extraAttack }), landlord = game.player("p0");
    // 虎杖起手上限 4，二档报价额外 2 张，先手 1 张。
    assert.equal(landlord.hand.length, 7);
    assert.equal(landlord.attackLimit, attackLimit);
    for (const seat of ["p0", "p1", "p2"]) {
      const player = game.player(seat);
      player.hand = [];
      if (seat !== "p0") assert.equal(player.attackLimit, 1);
      assert.equal(game.endTurn(seat), true);
    }
    assert.equal(game.currentPlayerId, "p0");
    assert.equal(game.round, 2);
    assert.equal(landlord.hand.length, laterDraw);
    assert.equal(landlord.attackLimit, attackLimit);
  }
});

test("地主额外突击与连射装置叠加，额外摸牌仍受冻结抵减", () => {
  const game = match(), landlord = game.player("p0");
  landlord.equipment.weapon = card("repeater");
  landlord.frozenDraw = 1;
  for (const seat of ["p0", "p1", "p2"]) {
    game.player(seat).hand = [];
    assert.equal(game.endTurn(seat), true);
  }
  assert.equal(landlord.attackLimit, 3);
  assert.equal(landlord.hand.length, 2);
  assert.equal(landlord.frozenDraw, 0);
});

test("地主可重复突击同一目标，二档还能增加一次突击", () => {
  const game = match({ extraDraw: true, extraAttack: true }, ["luffy", "kakashi", "itachi"]);
  const landlord = game.player("p0"), target = game.player("p1");
  landlord.hand = [card("attack", "slash-1"), card("attack", "slash-2")];
  target.hand = [];
  assert.equal(game.playCard("p0", "slash-1", "p1").ok, true);
  assert.equal(game.playCard("p0", "slash-2", "p1").ok, true);
  assert.equal(landlord.attacksUsed, 2);
  assert.equal(target.hp, 2);
  assert.equal(game.useActiveSkill("p0", "p0").ok, true);
  assert.equal(landlord.attackLimit, 3);
});

test("斗地主模拟使用同样的分档样本输出四组首轮退场和胜率对照", () => {
  const path = fileURLToPath(new URL("../scripts/landlord-simulation.mjs", import.meta.url));
  const output = execFileSync(process.execPath, [path, "--games=9", "--auction-games=6", "--seed=20261202"], { encoding: "utf8" });
  const { profiles } = JSON.parse(output);
  assert.deepEqual(Object.keys(profiles ?? {}), ["baseline", "draw", "attack", "both"]);
  for (const { fixed, auction } of Object.values(profiles)) {
    assert.deepEqual(
      fixed.bySeatAndBid.map(result => [result.seat, result.bid, result.games]),
      [[0, 1, 1], [0, 2, 1], [0, 3, 1], [1, 1, 1], [1, 2, 1], [1, 3, 1], [2, 1, 1], [2, 2, 1], [2, 3, 1]]
    );
    assert.equal(auction.overall.games, 6);
    assert.ok(fixed.overall.firstRoundEliminationRate >= 0 && fixed.overall.firstRoundEliminationRate <= 1);
    assert.ok(auction.overall.firstRoundEliminationRate >= 0 && auction.overall.firstRoundEliminationRate <= 1);
  }
});
