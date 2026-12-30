import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GameEngine } from "../src/engine.js";
import { cardDefinitions } from "../src/data.js";
import { APP_VERSION, GameSession, SAVE_KEY, restoreSavedMatch } from "../packaging/runtime/persistence.js";

import * as assistant from "../src/battle-assistant.js";

const card = (id, uid = id) => ({ ...cardDefinitions[id], uid });
const fixture = (mode = "ranked2v2", characterId = "ichigo") => {
  const game = new GameEngine({ modeId: mode, humanCharacterId: characterId, fixedAnchorSeat: 0, random: () => .43 }).setup();
  game.currentPlayerId = "p0";
  const actor = game.player("p0");
  actor.hand = [];
  actor.energy = 0;
  return { game, actor };
};

test("出牌建议优先使用低体力自救且查询不修改对局或消耗随机数", () => {
  assert.equal(typeof assistant.getBattleAdvice, "function", "缺少对战推荐查询");
  const { game, actor } = fixture();
  actor.hp = 1;
  actor.hand = [card("heal"), card("attack")];
  game.random = () => assert.fail("推荐不应使用战斗随机数");
  const before = JSON.stringify(game);
  const advice = assistant.getBattleAdvice(game, actor.id);
  assert.deepEqual([advice.kind, advice.cardUid, advice.targetId], ["card", "heal", "p0"]);
  assert.match(advice.reason, /体力/);
  assert.equal(JSON.stringify(game), before);
  assert.equal(game.playCard(actor.id, advice.cardUid, advice.targetId).ok, true);
});

test("建议过滤突击配额与应变化突击，重新定位前可重算", () => {
  assert.equal(typeof assistant.getBattleAdvice, "function", "缺少对战推荐查询");
  const { game, actor } = fixture();
  actor.attackLimit = 1;
  actor.attacksUsed = 0;
  actor.hand = [card("attack")];
  const original = assistant.getBattleAdvice(game, actor.id);
  assert.equal(original.cardUid, "attack");
  assert.ok(["p1", "p3"].includes(original.targetId));
  actor.attacksUsed = 1;
  assert.equal(assistant.getBattleAdvice(game, actor.id)?.kind, "end");
  actor.hand = [card("adapt")];
  const adapt = assistant.getBattleAdvice(game, actor.id);
  assert.equal(adapt?.targetId, "p0");
});

test("推荐和全场总览不随未公开的身份、牌面及伏笔变化", () => {
  assert.equal(typeof assistant.getBattleOverview, "function", "缺少全场公开状态查询");
  const { game, actor } = fixture("classic8");
  actor.roleId = "rebel";
  actor.hand = [card("attack"), card("guardian_oath")];
  const stranger = game.player("p1");
  stranger.revealed = false;
  stranger.roleId = "loyal";
  stranger.hand = [card("guard", "private-one")];
  stranger.plots = [{ uid: "private-plot", ownerId: stranger.id, targetId: actor.id, card: card("rhythm_break") }];
  const overview = assistant.getBattleOverview(game, actor.id);
  const advice = assistant.getBattleAdvice(game, actor.id);
  assert.equal(overview.find(row => row.id === stranger.id).role, "身份未公开");
  assert.equal(overview.find(row => row.id === actor.id).role, "破界者");
  assert.equal(overview.length, 8);
  stranger.roleId = "lone";
  stranger.hand = [card("heal", "private-two")];
  stranger.plots[0].card = card("guardian_oath");
  assert.deepEqual(assistant.getBattleOverview(game, actor.id), overview);
  assert.deepEqual(assistant.getBattleAdvice(game, actor.id), advice);
  assert.doesNotMatch(JSON.stringify(overview), /private-|节奏断点|守护誓约/);
});

test("技能状态显示动态费用、封存、换招，并屏蔽需要检查目标暗牌的技能", () => {
  assert.equal(typeof assistant.getSkillAvailability, "function", "缺少技能可用状态查询");
  const { game, actor } = fixture();
  actor.energy = 3;
  const availability = () => assistant.getSkillAvailability(game, actor.id, "signature");
  assert.match(availability().reason, /还需1点能量/);
  actor.signatureLocked = 1;
  assert.match(availability().reason, /封存/);
  actor.signatureLocked = 0;
  actor.energy = 4;
  assert.equal(availability().state, "ready");
  assert.equal(game.useSignature(actor.id, actor.id).ok, true);
  assert.equal(assistant.getSkillAvailability(game, actor.id, "active").name, "黑色月牙");

  const itachi = fixture("ranked2v2", "itachi");
  itachi.actor.energy = 4;
  const target = itachi.game.player("p1");
  itachi.actor.plots = [{ isFalse: true, targetId: target.id }];
  target.hand = [card("attack")];
  const privateCheck = () => assistant.getSkillAvailability(itachi.game, itachi.actor.id, "signature");
  const first = privateCheck();
  assert.equal(first.state, "uncertain");
  target.hand = [card("guard")];
  assert.deepEqual(privateCheck(), first);

  const zoro = fixture("ranked2v2", "zoro");
  zoro.actor.dreamState.awakened = true;
  assert.equal(assistant.getSkillAvailability(zoro.game, zoro.actor.id, "signature").cost, 3);
});

test("响应建议仅面向本人且未知反制内容保持半公开", () => {
  assert.equal(typeof assistant.getBattleAdvice, "function", "缺少对战推荐查询");
  const { game, actor } = fixture();
  game.pendingResponse = { type: "guard", targetId: actor.id, sourceId: "p1", required: 1, damage: 2 };
  actor.hp = 1;
  assert.equal(assistant.getBattleAdvice(game, actor.id).useCard, true);
  assert.equal(assistant.getBattleAdvice(game, "p2"), null);
  game.pendingResponse = { type: "counter", targetId: actor.id, sourceId: "p1", hidden: true, strategyCard: card("rhythm_break"), cardName: "未知伏笔" };
  const hidden = assistant.getBattleAdvice(game, actor.id);
  assert.match(hidden.reason, /未知伏笔/);
  game.pendingResponse.strategyCard = card("guardian_oath");
  assert.deepEqual(assistant.getBattleAdvice(game, actor.id), hidden);
});

test("实际救援选择可以定位自己的救援牌", () => {
  assert.equal(typeof assistant.getBattleAdvice, "function", "缺少对战推荐查询");
  const { game, actor } = fixture();
  actor.hp = 0;
  actor.hand = [card("heal", "rescuer-heal")];
  game.startDying(actor.id, "p1");
  const advice = assistant.getBattleAdvice(game, actor.id);
  assert.deepEqual([advice.kind, advice.choiceValue, advice.targetId], ["choice", "rescuer-heal", "p0"]);
  assert.ok(actor.dying);
});

test("炼狱处于1点体力时避免推荐确定会令自己重伤的玖之型", () => {
  const { game, actor } = fixture("ranked2v2", "rengoku");
  actor.hp = 1;
  actor.energy = 4;
  assert.ok(game.getSignatureTargets(actor.id).length > 0);
  assert.notEqual(assistant.getBattleAdvice(game, actor.id)?.kind, "signature");
});

test("介入推荐比较队友护盾与本人的承伤风险", () => {
  const { game, actor } = fixture();
  actor.hp = 1;
  actor.shield = 1;
  actor.hand = [card("intervene")];
  const ally = game.player("p2");
  ally.hp = 2;
  ally.shield = 3;
  game.beginAttack({ sourceId: "p1", targetId: ally.id, damage: 3, requiredGuards: 1, origin: "signature" });
  assert.equal(game.pendingResponse.type, "intervene");
  assert.equal(assistant.getBattleAdvice(game, actor.id).useCard, false);
  actor.hp = 4;
  ally.shield = 0;
  assert.equal(assistant.getBattleAdvice(game, actor.id).useCard, true);
});

test("0.7.0 重放现有 0.5.0 schema 2 命令和解放状态", () => {
  assert.equal(APP_VERSION, "0.7.0");
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const game = new GameSession({ config: { modeId: "ranked2v2", humanCharacterId: "ichigo", fixedAnchorSeat: 0 }, seed: 114, storage });
  game.execute("gainEnergy", "p0", 4);
  assert.equal(game.execute("useSignature", "p0", "p0").ok, true);
  const save = { ...game.createSave(), appVersion: "0.5.0" };
  storage.setItem(SAVE_KEY, JSON.stringify(save));
  const resumed = restoreSavedMatch(storage);
  assert.equal(resumed.session.engine.activeSkillOf("p0").name, "黑色月牙");
  assert.deepEqual(resumed.session.commands, save.commands);
  assert.equal(JSON.parse(storage.getItem(SAVE_KEY)).appVersion, "0.5.0");
});

test("全场状态可从牌桌与每种待处理弹窗打开，推荐只加入响应与选择窗口", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const section = id => html.match(new RegExp(`<dialog id="${id}"[\\s\\S]*?</dialog>`))?.[0] || "";
  assert.match(html, /id="battleAdviceButton"/);
  assert.match(html, /id="battleOverviewButton"/);
  for (const id of ["responseDialog", "choiceDialog", "discardDialog"]) assert.match(section(id), /data-battle-overview/);
  for (const id of ["responseDialog", "choiceDialog"]) assert.match(section(id), /data-battle-advice/);
  assert.doesNotMatch(section("discardDialog"), /data-battle-advice/);
  assert.match(section("battleAssistantDialog"), /id="locateBattleAdvice"/);
});
