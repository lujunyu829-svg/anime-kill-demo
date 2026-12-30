export const raidDifficulties = [
  { id: "normal", name: "普通", hp: 0, guards: 0 },
  { id: "hard", name: "困难", hp: 2, guards: 0 },
  { id: "extreme", name: "极限", hp: 4, guards: 1 }
];

export const raidBosses = [
  { id: "rift_king", name: "裂隙君主", glyph: "裂", color: "#c294ff", hp: 20, role: "打断蓄力", skills: [
    { name: "虚空双斩", text: "获得 1 盾，攻击体力最低的两人，各造成 1 点伤害。" },
    { name: "裂隙蓄能", text: "全体 2 伤害，基础需 2 防。行动前本轮累计受到 4 点实际伤害，改为全体 1 伤害、基础需 1 防。" },
    { name: "终焉倒数", text: "全体 1 伤害。进入此阶段的第三轮起，改为全体 3 伤害，基础需 2 防。" }
  ] },
  { id: "forge_titan", name: "熔炉巨像", glyph: "铸", color: "#ffa363", hp: 19, role: "破盾卸力", skills: [
    { name: "钢铁重锤", text: "轮初获得 1 盾，重击体力最高者，造成 2 伤害。出手前破盾则减至 1。" },
    { name: "熔核震荡", text: "轮初获得 2 盾，攻击体力最高的两人，各 2 伤害。出手前破盾则各减至 1。" },
    { name: "过热爆裂", text: "本阶段前三轮轮初获得 2 盾，全体 2 伤害。出手前破盾则各减至 1，否则基础需 2 防。第四轮起停止补盾，固定全体 2 伤害、基础需 2 防。" }
  ] },
  { id: "eclipse_moth", name: "蚀月蝶后", glyph: "蚀", color: "#67ead2", hp: 21, role: "净化毒素", skills: [
    { name: "蝶粉", text: "攻击手牌最多的两人，各 1 伤害。实际受伤者附加 2 层毒素。" },
    { name: "月蚀", text: "攻击全体，出手时仍中毒者受 2 伤害，其他人受 1 伤害。实际受伤者附 2 层毒素。" },
    { name: "万蝶噬心", text: "攻击全体，实际受伤者附 2 层毒素。出手时仍中毒者需 2 防且受 2 伤害，否则需 1 防且受 1 伤害。" }
  ] }
].map(boss => ({ ...boss, series: "次元讨伐", handLimit: 3 }));

export function raidSetup(bossId, difficulty) {
  const boss = raidBosses.find(b => b.id === bossId);
  const level = raidDifficulties.find(d => d.id === difficulty);
  if (!boss || !level) throw new Error("请选择有效的讨伐首领和难度");
  return { boss, level, phase: 0, elapsed: 0 };
}

// Lock intent before the first allied action. Damage, poison and shield checks
// resolve once at cast time, even if a guard or rescue pauses the volley.
export function planRaid(game) {
  const raid = game.raid, boss = game.players[2];
  const phase = Math.max(raid.phase, game.round >= 9 ? 3 : game.round >= 5 ? 2 : 1, boss.hp * 3 <= boss.maxHp ? 3 : boss.hp * 3 <= boss.maxHp * 2 ? 2 : 1);
  raid.elapsed = phase === raid.phase ? raid.elapsed + 1 : 1;
  raid.phase = phase;
  raid.startTaken = boss.stats.taken;
  raid.hits = null;
  const targets = game.players.filter(p => p.alive && p !== boss);
  if (boss.characterId === "forge_titan") {
    if (phase < 3 || raid.elapsed <= 3) game.gainShield(boss.id, phase === 1 ? 1 : 2);
    targets.sort((a,b) => b.hp - a.hp).splice(phase);
  } else if (phase === 1) {
    targets.sort((a,b) => boss.characterId === "rift_king" ? a.hp - b.hp : b.hand.length - a.hand.length).splice(2);
  }
  raid.targets = targets.map(p => p.id);
  game.log("event", "首领预告 · " + raidIntent(game));
}

function raidHits(game) {
  const { phase, elapsed, startTaken, level, targets } = game.raid;
  const boss = game.players[2];
  return targets.filter(id => game.player(id).alive).map(targetId => {
    let damage = 1, guards = 1;
    if (boss.characterId === "rift_king") {
      if (phase === 2 && boss.stats.taken - startTaken < 4) { damage = 2; guards = 2; }
      if (phase === 3 && elapsed >= 3) { damage = 3; guards = 2; }
    } else if (boss.characterId === "forge_titan" && (boss.shield || (phase === 3 && elapsed > 3))) {
      damage = 2;
      if (phase === 3) guards = 2;
    } else if (boss.characterId === "eclipse_moth" && phase >= 2 && game.player(targetId).poison) {
      damage = 2;
      if (phase === 3) guards = 2;
    }
    if (level.id !== "normal" || game.round >= 9) damage++;
    return { targetId, damage, requiredGuards: guards + level.guards };
  });
}

export function raidIntent(game) {
  const { boss, phase, elapsed, hits, startTaken } = game.raid;
  const actor = game.players[2];
  let note = "";
  if (boss.id === "rift_king" && phase === 2) note = " · 打断 " + Math.min(4, actor.stats.taken - startTaken) + "/4";
  if (boss.id === "rift_king" && phase === 3) note = elapsed >= 3 ? " · 狂暴" : " · " + (3 - elapsed) + " 轮后狂暴";
  if (boss.id === "forge_titan") note = phase === 3 && elapsed > 3 ? " · 熔核失控" : actor.shield ? " · 护盾 " + actor.shield : " · 已破盾";
  const attacks = hits ?? raidHits(game);
  if (game.pendingResponse?.origin === "raid") {
    const { targetId, damage, required } = game.pendingResponse;
    return boss.skills[phase - 1].name + " · " + game.nameOf(targetId) + "响应中 · " + damage + "伤/" + required + "防";
  }
  const summary = attacks.map(hit => (hit.targetId === "p0" ? "你" : game.nameOf(hit.targetId)) + " " + hit.damage + "伤/" + hit.requiredGuards + "防");
  return boss.skills[phase - 1].name + note + " · " + (summary.join("，") || "已出招");
}

export function raidStep(game, actor) {
  const raid = game.raid;
  if (!raid.hits) {
    const hits = raidHits(game);
    if (!hits.length) return { acted: false };
    raid.hits = hits;
    if (actor.characterId === "rift_king" && raid.phase === 1) game.gainShield(actor.id);
    actor.stats.active++;
    game.log("event", raid.boss.name + "发动「" + raid.boss.skills[raid.phase - 1].name + "」");
  }
  while (raid.hits.length) {
    const hit = raid.hits.shift();
    if (!game.player(hit.targetId).alive) continue;
    game.beginAttack({ ...hit, sourceId: actor.id, origin: "raid", skipIntervene: true });
    return { acted: true };
  }
  return { acted: false };
}
