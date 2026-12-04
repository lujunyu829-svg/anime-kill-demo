import { chooseLandlordAiBid, createLandlordAuction, submitLandlordBid } from "../src/data.js";
import { createSeededRandom } from "../src/random.js";
import { poolIds, runMatch, summarizeMatches } from "./simulation.mjs";

const option = (name, fallback) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
const games = Number(option("games", 3000));
const auctionGames = Number(option("auction-games", 1000));
const seedBase = Number(option("seed", 20261202));
if (![games, auctionGames, seedBase].every(value => Number.isSafeInteger(value) && value > 0)) {
  throw new Error("games、auction-games 和 seed 必须为正整数");
}
const pool = option("pool", "v0.4.0");
// The historical roster order also determines seeded auction selection.
const ids = pool === "v0.4.0"
  ? "naruto gaara sakura shikamaru itachi sasuke kakashi hinata jiraiya orochimaru luffy chopper zoro nami usopp sanji robin franky brook jinbe ichigo rukia tanjiro zenitsu inosuke shinobu giyu rengoku mitsuri nezuko akaza muzan gojo yuji mikasa armin".split(" ")
  : poolIds(pool);
const profiles = {
  baseline: { extraDraw: false, extraAttack: false },
  draw: { extraDraw: true, extraAttack: false },
  attack: { extraDraw: false, extraAttack: true },
  both: { extraDraw: true, extraAttack: true }
};
const profile = option("profile", "all");
if (profile !== "all" && !Object.hasOwn(profiles, profile)) throw new Error("未知斗地主补强配置：" + profile);

function simulate(count, auctioned, offset, landlordBuffs) {
  return Array.from({ length: count }, (_, i) => {
    const seed = seedBase + offset + i * 7919;
    const random = createSeededRandom(seed ^ 0x9e3779b9);
    const auction = createLandlordAuction(ids[Math.floor(random() * ids.length)], random, ids);
    if (auctioned) {
      while (!auction.result) submitLandlordBid(auction, chooseLandlordAiBid(auction, random));
    }
    const landlord = auction.result || {
      characterIds: auction.characterIds, landlordSeat: Math.floor(i / 3) % 3, bid: i % 3 + 1
    };
    return { ...runMatch({ seed, mode: "landlord1v2", landlord, landlordBuffs }), landlordSeat: landlord.landlordSeat, bid: landlord.bid };
  });
}

function stats(matches) {
  const { games, unfinished, residual, camps, avgRounds, p95Rounds, p99Rounds, maxRounds, maxSteps } = summarizeMatches(matches);
  const landlordWins = camps.landlord || 0;
  const firstRoundEliminations = matches.filter(match => match.firstRoundEliminated.length > 0).length;
  return { games, unfinished, residual, landlordWins, landlordRate: games ? landlordWins / games : null,
    firstRoundEliminations, firstRoundEliminationRate: games ? firstRoundEliminations / games : null,
    avgRounds, p95Rounds, p99Rounds, maxRounds, maxSteps };
}

function summarize(matches) {
  return {
    overall: stats(matches),
    byBid: [1, 2, 3].map(bid => ({ bid, ...stats(matches.filter(match => match.bid === bid)) })),
    bySeatAndBid: [0, 1, 2].flatMap(seat => [1, 2, 3].map(bid => ({
      seat, bid, ...stats(matches.filter(match => match.landlordSeat === seat && match.bid === bid))
    })))
  };
}

const results = {};
for (const [id, buffs] of Object.entries(profiles)) {
  if (profile !== "all" && profile !== id) continue;
  const fixed = summarize(simulate(games, false, 0, buffs));
  const auction = summarize(simulate(auctionGames, true, 100000003, buffs));
  results[id] = { buffs, fixed, auction };
  if ([fixed, auction].some(report => report.overall.unfinished || Object.keys(report.overall.residual).length)) process.exitCode = 1;
}
console.log(JSON.stringify({ seedBase, seedStep: 7919, auctionSeedOffset: 100000003, pool, profiles: results }, null, 2));
