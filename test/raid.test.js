import test from "node:test";
import assert from "node:assert/strict";
import { GameEngine } from "../src/engine.js";
import { characters } from "../src/data.js";
import { matchSnapshot } from "../src/match-record.js";
import { createSeededRandom } from "../src/random.js";
import { raidBosses, raidDifficulties, raidIntent } from "../src/raid.js";
import { GameSession, restoreSavedMatch, stateDigest } from "../packaging/runtime/persistence.js";

function raid(bossId = "rift_king", difficulty = "normal", seed = 11) {
  return new GameEngine({ modeId: "raid", humanCharacterId: "naruto", bossId, difficulty, random: createSeededRandom(seed) }).setup();
}

test("次元讨伐 · 三位公开队员先动，首领不进入选将池", () => {
  for (const boss of raidBosses) {
    const g = raid(boss.id);
    assert.equal(g.players[2].roleId, "boss");
    assert.equal(g.nameOf("p2"), boss.name);
    assert.equal(g.players[2].maxHp, boss.hp);
    assert.equal(characters.some(c => c.id === boss.id), false);
    assert.equal(new Set(g.players.map(p => p.characterId)).size, 4);
    assert.ok(g.players.every(p => p.revealed));
    assert.deepEqual([g.currentPlayerId, ...g.turnQueue], ["p0", "p1", "p3", "p2"]);
    for (const id of ["p0", "p1", "p3"]) {
      assert.equal(g.distance(id, "p2"), 1);
      assert.ok(g.aiIsAlly(id, "p0") && !g.aiIsAlly(id, "p2"));
    }
    assert.equal(g.deck.length + g.players.reduce((n,p) => n + p.hand.length, 0), 144);
  }
  assert.throws(() => raid("unknown"));
  assert.throws(() => raid("rift_king", "unknown"));
});

test("裂隙君主 · 轮初锁定，只有实际伤害打断蓄力，第三轮狂暴", () => {
  const g = raid();
  const boss = g.players[2];
  boss.hp = 13;
  g.startRound();
  assert.equal(g.raid.phase, 2);
  g.gainShield(boss.id);
  g.dealDamage("p0", boss.id, 4, "strategy");
  assert.match(raidIntent(g), /打断 3\/4.*2伤\/2防/);
  g.dealDamage("p0", boss.id, 1, "strategy");
  assert.match(raidIntent(g), /打断 4\/4.*1伤\/1防/);
  boss.hp = 6;
  assert.equal(g.raid.phase, 2);
  g.startRound();
  assert.match(raidIntent(g), /2 轮后狂暴/);
  g.startRound();
  g.startRound();
  assert.match(raidIntent(g), /狂暴.*3伤\/2防/);
});

test("熔炉巨像 · 时间进阶、破盾减伤与极限额外需求", () => {
  const g = raid("forge_titan", "extreme");
  const boss = g.players[2];
  assert.equal(boss.shield, 1);
  assert.equal(boss.maxHp, 23);
  g.round = 8;
  g.startRound();
  assert.equal(boss.shield, 3);
  assert.match(raidIntent(g), /3伤\/3防/);
  g.dealDamage("p0", "p2", 3, "strategy");
  assert.match(raidIntent(g), /已破盾.*2伤\/2防/);
  g.startRound();
  g.startRound();
  boss.shield = 0;
  g.startRound();
  assert.equal(boss.shield, 0);
  assert.match(raidIntent(g), /熔核失控.*3伤\/3防/);
});

test("蚀月蝶后 · 防住或护盾全吸收不附毒，净化可解除强化", () => {
  const g = raid("eclipse_moth"), p = g.players[0];
  g.gainShield(p.id);
  g.dealDamage("p2", p.id, 1, "raid");
  assert.equal(p.poison, 0);
  g.dealDamage("p2", p.id, 1, "raid");
  assert.equal(p.poison, 2);
  g.players[2].hp = 6;
  g.startRound();
  assert.match(raidIntent(g), /你 2伤\/2防/);
  p.poison = 0;
  assert.match(raidIntent(g), /你 1伤\/1防/);
  p.hand = [{ id: "guard", uid: "guard-test" }];
  g.beginAttack({ sourceId: "p2", targetId: p.id, origin: "raid" });
  assert.ok(g.pendingResponse);
  g.respond(true);
  assert.equal(p.poison, 0);
});

test("讨伐中本人退场仍可由同伴取胜，首领不参与战绩评奖", () => {
  const g = raid();
  g.eliminate("p0","p2");
  g.eliminate("p1","p2");
  assert.equal(g.winner, null);
  g.eliminate("p2","p3");
  const match = matchSnapshot(g);
  assert.ok(match.won);
  assert.equal(match.finish, "首领退场");
  assert.deepEqual(match.raid, { bossId: "rift_king", difficulty: "normal" });
  assert.deepEqual(match.players[2].titles, []);
  const loss = raid();
  for (const id of ["p0","p1","p3"]) loss.eliminate(id,"p2");
  assert.equal(loss.winner.camp, "boss");
  assert.equal(matchSnapshot(loss).residual, false);
});

test("讨伐存档 · 真实首领防御窗口恢复，剩余目标只结算一次", () => {
  const storage = { setItem(k,v) { this.value = v; }, getItem() { return this.value; } };
  const config = { modeId: "raid", humanCharacterId: "naruto", bossId: "rift_king", difficulty: "hard" };
  const s = new GameSession({ config, seed: 4, storage });
  const actor = s.engine.players[0];
  s.execute("endTurn","p0");
  s.execute("confirmDiscard","p0",actor.hand.slice(-2).map(c => c.uid));
  for (const id of ["p1","p3"]) s.execute("endTurn", id);
  s.execute("aiStep","p2");
  assert.equal(s.engine.pendingResponse?.origin, "raid");
  assert.equal(s.engine.raid.hits.length, 1);
  const restored = restoreSavedMatch(storage).session;
  for (const session of [s,restored]) {
    session.execute("respond",true);
    session.execute("aiStep","p2");
    assert.equal(session.engine.raid.hits.length, 0);
    assert.equal(session.engine.players[2].stats.active, 1);
    assert.equal(session.engine.players[0].hp, 4);
  }
  assert.deepEqual(stateDigest(s.engine),stateDigest(restored.engine));
});

test("0.6.0 普通存档沿用 schema 2，恢复时没有首领配置", () => {
  const s = new GameSession({config:{modeId:"ranked2v2",humanCharacterId:"naruto"}, seed:7, storage:null});
  const save = { ...s.createSave(), appVersion:"0.6.0" };
  const { session } = restoreSavedMatch({ getItem: () => JSON.stringify(save) });
  assert.deepEqual(stateDigest(session.engine), save.stateDigest);
  assert.equal(session.engine.raid, undefined);
});

for (const boss of raidBosses) test(boss.name + " · 三档难度跨角色完整对局", () => {
  for (const level of raidDifficulties) for (let i = 0; i < 12; i++) {
    const g = raid(boss.id, level.id, 70001+i);
    g.players[0].human = false;
    for (let step = 0; !g.winner && step < 4000; step++) if (!g.aiStep().acted) g.endTurn();
    assert.ok(g.winner);
    g.players[0].human = true;
    assert.ok(!matchSnapshot(g).residual);
    assert.deepEqual(g.raid.hits, []);
  }
});
