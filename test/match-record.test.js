import test from "node:test";
import assert from "node:assert/strict";
import { GameEngine } from "../src/engine.js";
import { cardDefinitions } from "../src/data.js";
import { matchSnapshot, addMatch, emptyProfile, readProfile, PROFILE_KEY, RECORD_VERSION } from "../src/match-record.js";
import { sortedHand, previewStrike } from "../src/battle-assistant.js";
import { GameSession, restoreSavedMatch, SAVE_KEY, APP_VERSION } from "../packaging/runtime/persistence.js";


function setup(hero = "naruto", extra = {}) {
  const game = new GameEngine({ modeId: "ranked2v2", humanCharacterId: hero, fixedAnchorSeat: 0,
    characterPool: ["sakura","shikamaru","sasuke"], random: () => .45, ...extra }).setup();
  const [me, enemy, ally, other] = game.players;
  for (const p of game.players) p.hand = [];
  return { game, me, enemy, ally, other };
}
const card = (id, uid = id) => ({ ...cardDefinitions[id], uid });

test("统计按实际伤害、回复和护盾计入，体力流失不算伤害", () => {
  const {game,me,enemy,ally} = setup();
  assert.deepEqual(game.players.map(p => p.stats.drawn), [1,0,0,0]);
  game.gainShield(ally.id, 6, me.id);
  game.gainShield(ally.id, 1, me.id);
  game.dealDamage(enemy.id, ally.id, 4);
  game.loseHp(me.id, 1);
  game.resolveHeal(me.id, me.id);
  game.resolveHeal(me.id, ally.id);
  game.resolveHeal(me.id, ally.id);
  assert.deepEqual([me.stats.granted, ally.stats.shields, ally.stats.absorbed, enemy.stats.damage, ally.stats.taken], [3,3,3,1,1]);
  assert.deepEqual([me.stats.healing, me.stats.selfHeal, me.stats.taken], [1,1,0]);
  assert.equal(matchSnapshot(game), null);
});

test("救援、阵营胜负、低血击败与战后称号按结算生成，战报不保留暗牌", () => {
  const {game,me,enemy,ally,other} = setup();
  me.hand = [card("heal","rescue"),card("counter","secret-uid")];
  game.dealDamage(enemy.id,ally.id,ally.hp);
  assert.equal(game.pendingChoice.decision.kind, "rescue");
  game.resolveChoice(me.id,"rescue");
  assert.equal(ally.hp,1);
  assert.equal(me.stats.rescues,1);
  me.hp = 1;
  game.eliminate(other.id,me.id);
  game.eliminate(enemy.id,me.id);
  game.logs = [];
  const result = matchSnapshot(game);
  assert.ok(result.won && !result.residual);
  assert.equal(result.camp,"azure");
  assert.equal(result.players[0].kills,2);
  assert.ok(result.players[0].titles.includes("逆转乾坤"));
  assert.ok(result.players[0].titles.includes("救死扶伤"));
  assert.ok(!JSON.stringify(result).includes("secret-uid"));
  assert.equal(result.version,APP_VERSION);
});

test("支援贡献可以获得 MVP，取消事件只记一次", () => {
  const {game,me,enemy,ally,other} = setup();
  game.gainShield(ally.id, 3, me.id);
  const attack = card("attack");
  game.notifyCardCancelled(enemy.id,"取消",attack,ally.id,me.id);
  game.notifyCardCancelled(enemy.id,"取消",attack,ally.id,me.id);
  game.eliminate(enemy.id,ally.id);
  game.eliminate(other.id,ally.id);
  const result=matchSnapshot(game);
  assert.equal(result.players[0].cancelled,1);
  assert.ok(result.players[0].titles.includes("全场最佳"));
});

test("弃置代价、手动弃牌和 AI 弃牌各计一次，响应不计弃牌", () => {
  const {game,me,enemy} = setup();
  me.hand = [card("attack"),card("guard"),card("heal")];
  game.discardCost(me.id,"attack");
  game.requestDiscard(me.id,1);
  game.confirmDiscard(me.id,["heal"]);
  game.spendGuards(me.id,1);
  enemy.hand = [card("focus")];
  game.requestDiscard(enemy.id,1);
  assert.deepEqual([me.stats.discarded,enemy.stats.discarded],[2,1]);
});

test("梦想记录首次觉醒轮次并保留至结算", () => {
  const {game,me,enemy,other} = setup("luffy");
  for (game.round=1; game.round<=4; game.round++) {
    game.dealDamage(me.id,enemy.id,1,"attack");
    game.resolveHeal(enemy.id,enemy.id);
    game.dealDamage(me.id,enemy.id,1,"attack");
    game.resolveHeal(enemy.id,enemy.id);
  }
  game.eliminate(enemy.id,me.id);
  game.eliminate(other.id,me.id);
  const p=matchSnapshot(game).players[0];
  assert.equal(p.dream,3);
  assert.equal(p.awakeRound,3);
});

test("裂隙收束和军八界主退场区分结局", () => {
  const {game,me,ally} = setup();
  game.eliminate(ally.id);
  game.riftCollapseActive = true;
  me.hp = 1;
  game.finishTurnAfterEffects(me.id);
  assert.equal(matchSnapshot(game).reason,"rift");
  const army = new GameEngine({modeId:"classic8",humanCharacterId:"ichigo"}).setup();
  army.eliminate(army.players.find(p=>p.roleId==="lord").id);
  assert.equal(matchSnapshot(army).reason,"chaos");
});

test("历史只保留最近50局，长期战绩、胜率、连胜和角色最高伤害独立", () => {
  const profile=emptyProfile();
  for(let i=0; i<53; i++) addMatch(profile,{endedAt:i,won:i!==10,mode:"ranked2v2",
    players:[{characterId:"ichigo",human:true,damage:52-i,titles:[]}]});
  assert.deepEqual([profile.games,profile.wins,profile.bestDamage,profile.bestStreak],[53,52,52,42]);
  assert.equal(profile.history.length,50);
  assert.equal(profile.history.at(-1).endedAt,3);
  assert.equal(profile.history[0].endedAt,52);
  assert.equal(profile.characters.ichigo.bestDamage,52);
  assert.equal(profile.modes.ranked2v2.games,53);
  assert.equal(PROFILE_KEY===SAVE_KEY,false);
  assert.deepEqual(readProfile({getItem:()=>JSON.stringify(profile)}),profile);
  assert.throws(()=>readProfile({getItem:()=>'{"schema":2}'}));
  assert.equal(RECORD_VERSION,APP_VERSION);
});

test("手牌整理与预览不改变实体顺序、状态、命令或随机数，不读取暗牌", () => {
  const {game,me,enemy}=setup();
  me.hand=[card("armor"),card("counter"),card("attack")];
  assert.deepEqual(sortedHand(me.hand).map(c=>c.id),["attack","counter","armor"]);
  assert.equal(me.hand[0].id,"armor");
  me.turnFlags.nextAttackBonus=true;
  me.turnFlags.landlordPress=true;
  enemy.equipment.armor=card("armor");
  enemy.shield=1;
  game.random=()=>{throw Error("预览不得取随机数")};
  const before=JSON.stringify(game);
  const estimate=previewStrike(game,me,enemy,me.hand[2]);
  assert.deepEqual(estimate,{guards:2,damage:2,absorbed:1,loss:0,distance:1});
  assert.equal(JSON.stringify(game),before);
  Object.defineProperty(enemy,"hand",{get(){throw Error("偷看手牌")}});
  Object.defineProperty(enemy,"plots",{get(){throw Error("偷看伏笔")}});
  me.equipment.weapon=card("piercer");
  assert.equal(previewStrike(game,me,enemy,me.hand[2]).loss,1);
});

test("蓝染、冬狮郎、露琪亚和剑八的新收益与旧规则隔离", () => {
  for(const legacy05 of [true,false]){
    for(const hero of ["aizen","hitsugaya","rukia","kenpachi"]){
      const {game,me,enemy}=setup(hero,{legacy05});
      me.energy=4;
      if(hero==="kenpachi"){
        me.hp-=2;
        game.completeTurnStart(me.id);
        assert.equal(me.hand.length,legacy05?1:3);
      }else{
        assert.ok(game.useActiveSkill(me.id,enemy.id).ok);
        assert.equal(me.stats.active,1);
        if(hero==="rukia"){
          assert.equal(me.hand.length,0);
          assert.ok(game.useSignature(me.id,enemy.id).ok);
          assert.equal(me.stats.signature,1);
        }
        assert.equal(me.hand.length,legacy05?0:1);
        assert.equal(game.useActiveSkill(me.id,enemy.id).ok,false);
      }
    }
  }
  const {game,me,enemy}=setup("hitsugaya");
  me.bleach.iceFlowers=1;
  game.useActiveSkill(me.id,enemy.id);
  assert.equal(me.hand.length,0);
});

test("schema 2 从旧版续局再保存仍采用旧规则，新局恢复保留统计与时间", () => {
  for (const version of ["0.5.0","0.5.1",APP_VERSION]){
    const map=new Map();
    const storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
    const config={modeId:"ranked2v2",humanCharacterId:"aizen",fixedAnchorSeat:0,legacy05:version!==APP_VERSION};
    const session=new GameSession({config,storage,seed:54});
    session.execute("useActiveSkill","p0","p1");
    session.execute("requestDiscard","p0",1);
    const save=session.createSave();
    save.appVersion=version;
    delete save.config.legacy05;
    storage.setItem(SAVE_KEY, JSON.stringify(save));
    const recovered=restoreSavedMatch(storage).session;
    recovered.saveNow();
    const again=restoreSavedMatch(storage).session;
    assert.deepEqual(again.engine.player("p0").stats,session.engine.player("p0").stats);
    assert.equal(again.engine.legacy05,version!==APP_VERSION);
    assert.equal(again.engine.startedAt,session.engine.startedAt);
    assert.equal(again.engine.pendingDiscard.count,1);
  }
});
