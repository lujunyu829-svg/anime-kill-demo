export const RECORD_VERSION = "0.7.0";
export const PROFILE_KEY = "anime-kill.profile.v1";

export function newMatchStats() {
  return { damage: 0, taken: 0, healing: 0, selfHeal: 0, shields: 0, granted: 0, absorbed: 0, protected: 0,
    kills: 0, clutch: 0, rescues: 0, cancelled: 0, active: 0, signature: 0, drawn: 0, discarded: 0, awakeRound: 0 };
}

export function trackMatchEvent(game, event) {
  const { type, sourceId, targetId, amount } = event;
  const source = game.player(sourceId), target = game.player(targetId);
  switch (type) {
    case "damageApplied":
      if (source && source !== target) source.stats.damage += event.actualHpLoss;
      target.stats.taken += event.actualHpLoss;
      break;
    case "playerEliminated":
      if (source && !game.isAlly(sourceId, targetId)) {
        source.stats.kills++;
        if (source.hp === 1) source.stats.clutch++;
      }
      break;
    case "cardCancelled":
      if (event.cancelledById && event.cancelledById !== sourceId) game.player(event.cancelledById).stats.cancelled++;
      break;
    case "shieldGranted":
      target.stats.shields += amount;
      if (source && source !== target) source.stats.granted += amount;
      break;
    case "shieldAbsorbed": target.stats.absorbed += amount; break;
    case "damageProtected": source.stats.protected += amount; break;
    case "dreamProgress": if (event.progress === 3) target.stats.awakeRound = game.round; break;
  }
}

const finishReasons = {
  raiders: "首领退场", boss: "讨伐队全部退场",
  rift: "裂隙收束导致终局", azure: "绯队全部退场", crimson: "苍队全部退场",
  coalition: "地主退场", landlord: "联军全部退场", chaos: "界主退场",
  order: "破界者与独行者全部退场", lone: "独行者成为最后存活者"
};

export function matchSnapshot(game) {
  if (!game.winner) return null;
  const players = game.players.map(p => {
    const s = p.stats;
    const score = s.damage * 2 + s.healing * 3 + s.rescues * 3 + s.kills * 3
      + (s.cancelled + s.protected + s.granted) * 2 + s.absorbed + Math.min(4, s.taken);
    return { ...s, characterId: p.characterId, roleId: p.roleId, human: p.human,
      dream: p.dreamState?.progress ?? null, score, titles: [] };
  });
  const contenders = players.filter(p => p.roleId !== "boss");
  const best = Math.max(...contenders.map(p => p.score));
  for (const player of players) {
    if (player.roleId === "boss") { player.grade = "—"; continue; }
    const ratio = best ? player.score / best : 0;
    player.grade = ratio >= .9 ? "S" : ratio >= .65 ? "A" : ratio >= .4 ? "B" : "C";
    if (player.clutch) player.titles.push("逆转乾坤");
  }
  for (const [title, value] of [
    ["全场最佳", p => p.score], ["一骑当千", p => p.damage],
    ["坚不可摧", p => p.taken + p.absorbed], ["救死扶伤", p => p.healing + p.rescues],
    ["运筹帷幄", p => p.cancelled + p.protected + p.granted]
  ]) {
    const max = Math.max(...contenders.map(value));
    if (max) for (const player of contenders) if (value(player) === max) player.titles.push(title);
  }
  const reason = game.endReason || game.winner.camp;
  return { version: RECORD_VERSION, startedAt: game.startedAt, endedAt: game.endedAt,
    ...(game.raid ? { raid: { bossId: game.raid.boss.id, difficulty: game.raid.level.id } } : {}),
    mode: game.mode.id, rounds: game.round, camp: game.winner.camp, winner: game.winner.label,
    won: game.humanWon(), reason, finish: finishReasons[reason], rift: game.riftCollapseActive,
    residual: Boolean(game.pendingChoice || game.pendingResponse || game.pendingDiscard || game.pendingStrategySequence
      || game.activeCardContext || game.players.some(p => p.dying)), players };
}

export function emptyProfile() {
  return { schema: 1, games: 0, wins: 0, streak: 0, bestStreak: 0, bestDamage: 0,
    modes: {}, characters: {}, history: [] };
}

export function readProfile(storage) {
  const raw = storage.getItem(PROFILE_KEY);
  if (!raw) return emptyProfile();
  const data = JSON.parse(raw);
  if (data?.schema !== 1 || !Array.isArray(data.history) || !data.characters || !data.modes
    || ![data.games, data.wins, data.bestDamage, data.streak, data.bestStreak].every(Number.isSafeInteger)
    || !data.history.every(m => Array.isArray(m?.players) && m.players.some(p => p?.human)
      && m.players.every(p => Array.isArray(p?.titles)))) throw Error("档案格式错误");
  return data;
}

export function addMatch(profile, match) {
  const hero = match.players.find(p => p.human);
  const character = profile.characters[hero.characterId] ??= { games: 0, wins: 0, bestDamage: 0 };
  const mode = profile.modes[match.mode] ??= { games: 0, wins: 0 };
  for (const item of [profile, mode, character]) {
    item.games++;
    if (match.won) item.wins++;
  }
  profile.streak = match.won ? profile.streak + 1 : 0;
  profile.bestStreak = Math.max(profile.bestStreak, profile.streak);
  profile.bestDamage = Math.max(profile.bestDamage, hero.damage);
  character.bestDamage = Math.max(character.bestDamage, hero.damage);
  profile.history.unshift(match);
  profile.history.length = Math.min(50, profile.history.length);
}
