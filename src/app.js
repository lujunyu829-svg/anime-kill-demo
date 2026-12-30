import { raidBosses, raidDifficulties, raidIntent } from "./raid.js";
import { GameEngine } from "./engine.js";
import { activeSkills, activeCardDefinitions, cardArtPath, cardDefinitions, characters, chooseLandlordAiBid, createLandlordAuction, deckProfiles, landlordBidOptions, landlordStartingBonus, landlordStanceText, modes, roles, getCharacter, portraitPath, submitLandlordBid, tableSeatPosition } from "./data.js";
import { getBleachForm, getBleachStatuses } from "./packs/bleach.js";
import { createRandomSeed, createSeededRandom } from "./random.js";
import { getBattleAdvice, getBattleOverview, getSkillAvailability, sortedHand, previewStrike } from "./battle-assistant.js";

import { RECORD_VERSION } from "./match-record.js";
import { bindProfile, renderFinalReport } from "./record-ui.js";

const $ = selector => document.querySelector(selector);
const lobby = $("#lobby"), game = $("#game");
const modeList = $("#modeList"), characterList = $("#characterList"), seriesFilters = $("#seriesFilters");
const characterPreview = $("#characterPreview");
const landlordDialog = $("#landlordDialog");
const battleAssistantDialog = $("#battleAssistantDialog");
const rulesDialog = $("#rulesDialog"), cardCodexDialog = $("#cardCodexDialog"), playerDetailDialog = $("#playerDetailDialog"), cardDetailDialog = $("#cardDetailDialog"), responseDialog = $("#responseDialog"), discardDialog = $("#discardDialog"), choiceDialog = $("#choiceDialog"), resultDialog = $("#resultDialog");

let selectedMode = "classic8";
let selectedBoss = raidBosses[0].id, selectedDifficulty = "normal";
$("#raidRules").hidden = false;
$(".brand small").textContent = `v${RECORD_VERSION} · 次元讨伐`;
let selectedCharacter = "naruto";
let selectedSeries = "火影忍者";
let engine = null;
let selectedCard = null;
let selectingSignature = false;
let selectingActive = false;
let aiTimer = null;
let handSorted = false;
let aiSpeed = 1;
const speeds = [0.5, 1, 2, 4];
let toastTimer = null;
let lastMode = null;
let landlordAuction = null;
let codexFilter = "all";
let selectedCodexCard = "attack";
let discardSelection = new Set();
let activeDiscardPromptId = null;
let inspectedPlayerId = null;
let inspectedCardUid = null;
let identityPredictions = new Map();
let previousHp = new Map();
let openBattlePanel = null;
let viewedAdvice = null;
let adviceToLocate = null;
let locatedAdvice = null;
let assistantOpener = null;

const cardTypeLabels = { basic: "基础牌", strategy: "策略牌", equipment: "装备牌" };
const cardColorMap = { red: "#ff667f", blue: "#6ecdf2", green: "#65dda3", gold: "#f5c66a", violet: "#9d7df2", cyan: "#6be1ea", orange: "#f29a5b" };
const targetLabels = { self: "自身", enemy: "敌方", ally: "友方", marked: "棋子目标", illusion: "幻象目标", swapMarked: "天手力标记", scouted: "白眼锁定" };
const slotLabels = { weapon: "武器槽", armor: "防具槽", charm: "饰品槽" };
const strategyKindLabels = { instant: "即时策略", plot: "暗置伏笔", response: "响应策略" };
const predictionRoleIds = ["loyal", "rebel", "lone"];

document.addEventListener("error", event => {
  if (event.target instanceof HTMLImageElement && event.target.hasAttribute("data-portrait")) event.target.remove();
}, true);

function artMarkup(card, className, alt = "") {
  const path = cardArtPath(card.id);
  return path ? `<span class="${className}"><img src="${path}" alt="${alt}" draggable="false" decoding="async"></span>` : `<span class="${className} generated-art" aria-label="${alt}"><i>${card.icon}</i><b>${card.strategyKind === "plot" ? "PLOT" : card.type === "equipment" ? "GEAR" : card.type === "strategy" ? "TACTIC" : "BASIC"}</b></span>`;
}

function cardRuleText(card) { return card.fullDescription || card.description; }

function hpPips(player, className = "") {
  const current = Math.max(0, player.hp);
  if (player.roleId === "boss") return `<meter class="raid-health" min="0" max="${player.maxHp}" value="${current}" aria-label="首领体力"></meter>`;
  const hearts = Array.from({ length: player.maxHp }, (_, index) => `<i class="${index < current ? "full" : "empty"}" aria-hidden="true">${index < current ? "♥" : "♡"}</i>`).join("");
  return `<span class="hp-pips ${className}" role="img" aria-label="体力 ${current}/${player.maxHp}" title="体力 ${current}/${player.maxHp}">${hearts}</span>`;
}

function dreamBadge(player, character) {
  if (!character?.dream || !player?.dreamState) return "";
  const state = player.dreamState;
  return `<span class="dream-badge ${state.awakened ? "dream-awakened" : ""}" title="梦想：${character.dream.name}">${state.awakened ? "觉醒" : `航迹 ${state.progress}/3`}</span>`;
}

function demonStatusBadges(player) {
  const viewerId = engine.players.find(item => item.human)?.id;
  const visible = engine.getVisibleDemonSlayerState(viewerId, player.id);
  const badges = [];
  if (visible.breathReady) badges.push(["呼", "呼吸态：下次本人回合结束前可用于强化"]);
  if (visible.bloodFlame) badges.push(["爆", "爆血印：可用于再生或爆血净化"]);
  if (visible.scentMarkedBy) badges.push(["破", "破绽：下次普通突击需要额外防御"]);
  if (visible.compassMarkedBy) badges.push(["罗", "罗针锁定"]);
  if (visible.bloodMarkedBy) badges.push(["血", "血印：下一张完成结算的非响应牌后中毒"]);
  if (visible.flameGuardOwnerId || visible.stillWaterGuardOwnerId || visible.deadCalmOwnerId || visible.nezukoAidOwnerId) badges.push(["护", "已有守护效果，详情可查看来源与时效"]);
  return badges.length ? `<span class="demon-status-mini" aria-label="鬼灭角色状态">${badges.slice(0, 3).map(([glyph, title]) => `<i title="${title}">${glyph}</i>`).join("")}</span>` : "";
}

function cardTags(card) {
  const tags = [cardTypeLabels[card.type], `标准 ×${deckProfiles.standard144[card.id]}`, `精简 ×${deckProfiles.compact80[card.id]}`];
  if (card.strategyKind) tags.push(strategyKindLabels[card.strategyKind]);
  if (card.responseOnly) tags.push("仅响应窗口使用");
  if (card.slot) tags.push(slotLabels[card.slot]);
  return tags;
}

function bleachFormBadge(player) {
  const form = getBleachForm(engine, player.id);
  return form ? `<span class="bleach-form-badge">${form}</span>` : "";
}

function characterSkillEntries(character, active = activeSkills[character.id]) {
  const entries = [
    { name: active.name, kind: "主动技", meta: `${active.costText} · ${targetLabels[active.target] || "指定目标"}`, text: active.text, icon: "动", active: true },
    ...character.skills.map(skill => ({ name: skill.name, kind: "角色特性", meta: "持续生效", text: skill.text, icon: "常" })),
    { name: character.signature.name, kind: "招牌技", meta: `${character.signature.cost} 能量 · ${targetLabels[character.signature.target] || "指定目标"}`, text: character.signature.text, icon: "奥", signature: true }
  ];
  if (engine?.legacy05) {
    const oldText = {
      "遇强则强": "每轮首次受到敌方实际伤害后，下一张普通突击攻击距离+1，最晚在自己下个回合结束时失效。",
      "卍解·白霞罚": "引爆月白，发动2伤害、需2防的技能攻击。结算后进入解冻，至本回合结束前不能主动使用突击或伤害策略牌。",
      "镜花水月": "标记距离2内敌人，至自己下回合开始。其下次突击你时可发动完全催眠。",
      "冰轮丸": "给距离2内一名敌人施加冰缚，至自己下回合开始。"
    };
    for (const skill of entries) if (oldText[skill.name]) skill.text = oldText[skill.name];
  }
  return entries;
}

function renderRaidSetup() {
  const panel = $("#raidSetup");
  panel.hidden = selectedMode !== "raid";
  if (panel.hidden) return;
  const boss = raidBosses.find(b => b.id === selectedBoss);
  const level = raidDifficulties.find(d => d.id === selectedDifficulty);
  panel.style.setProperty("--boss", boss.color);
  panel.innerHTML = `<div class="raid-heading"><h3>选择讨伐目标</h3><div>${raidDifficulties.map(d =>
    `<button type="button" data-difficulty="${d.id}" aria-pressed="${d.id === level.id}">${d.name}</button>`).join("")}</div></div>
    <div class="raid-grid">${raidBosses.map(b => `<button type="button" style="--boss:${b.color}" data-boss="${b.id}" aria-pressed="${b.id === boss.id}">
      <img src="${portraitPath(b.id)}" alt=""><span><small>${b.role}</small><strong>${b.name}</strong>♥ ${b.hp + level.hp} 体力</span></button>`).join("")}</div>
    <div class="raid-phases">${boss.skills.map((skill,i) => `<div><b>0${i+1}　${skill.name}</b><p>${skill.text}</p></div>`).join("")}</div>
    <p>你与两名随机队友先行动，首领最后出招。剩余体力到 2/3、1/3 或第 5、9 轮时进阶。<strong>${level.id === "normal" ? "第 9 轮起伤害 +1" : "每击伤害 +1" + (level.guards ? "，防御需求 +1" : "")}</strong></p>`;
  $("#startButton").firstChild.textContent = "挑战" + boss.name + " ";
}

$("#raidSetup").addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.boss) selectedBoss = button.dataset.boss;
  if (button.dataset.difficulty) selectedDifficulty = button.dataset.difficulty;
  renderRaidSetup();
  $("#raidSetup").querySelector(button.dataset.boss ? "[data-boss][aria-pressed=true]" : "[data-difficulty][aria-pressed=true]").focus({ preventScroll: true });
});

function renderLobby() {
  modeList.innerHTML = modes.map(mode => `
    <article class="mode-card ${mode.id === selectedMode ? "selected" : ""}" data-mode="${mode.id}" style="--accent:var(--${mode.accent})">
      <span class="tag">${mode.badge}</span><h3>${mode.name}</h3><b>${mode.label}</b><p>${mode.description}</p>
    </article>`).join("");
  const series = [...new Set(characters.map(character => character.series))];
  const seriesOptions = ["all", ...series];
  seriesFilters.innerHTML = seriesOptions.map(seriesId => {
    const count = seriesId === "all" ? characters.length : characters.filter(character => character.series === seriesId).length;
    const label = seriesId === "all" ? "全部作品" : seriesId;
    return `<button type="button" data-series="${seriesId}" class="${selectedSeries === seriesId ? "selected" : ""}" aria-pressed="${selectedSeries === seriesId}"><span>${label}</span><b>${count}</b></button>`;
  }).join("");
  const visibleCharacters = selectedSeries === "all" ? characters : characters.filter(character => character.series === selectedSeries);
  characterList.innerHTML = visibleCharacters.map(character => `
    <button class="character-choice ${character.id === selectedCharacter ? "selected" : ""}" data-character="${character.id}" style="--char:${character.color}" aria-pressed="${character.id === selectedCharacter}">
      <span class="role-chip">${character.role}</span>${character.pack ? `<span class="pack-chip">${character.pack}</span>` : ""}<span class="choice-avatar" data-glyph="${character.glyph}"><img data-portrait src="${portraitPath(character.id)}" alt="${character.name}立绘"></span>
      <h4>${character.name}</h4><p>${character.series}</p><small>体力 ${character.hp} · 手牌 ${character.handLimit}</small>
    </button>`).join("");
  $("#startButton").firstChild.textContent = selectedMode === "landlord1v2" ? "开始叫分 " : "进入对局 ";
  renderRaidSetup();
  renderCharacterPreview(selectedCharacter);
}

seriesFilters.addEventListener("click", event => {
  const button = event.target.closest("[data-series]");
  if (!button) return;
  selectedSeries = button.dataset.series;
  const current = getCharacter(selectedCharacter);
  if (selectedSeries !== "all" && current?.series !== selectedSeries) selectedCharacter = characters.find(character => character.series === selectedSeries)?.id || selectedCharacter;
  renderLobby();
});

function renderCharacterPreview(characterId) {
  const character = getCharacter(characterId);
  if (!character) return;
  const skillCards = characterSkillEntries(character);
  characterPreview.style.setProperty("--char", character.color);
  characterPreview.innerHTML = `
    <div class="preview-portrait" data-glyph="${character.glyph}"><img data-portrait src="${portraitPath(character.id)}" alt="${character.name}技能预览立绘"></div>
    <div class="preview-content">
      <div class="preview-heading"><div><span>${character.series}${character.pack ? ` · 扩展包「${character.pack}」` : ""}</span><h3>${character.name}</h3></div><div class="preview-stats"><b>${character.role}</b><span>体力 ${character.hp}</span><span>手牌上限 ${character.handLimit}</span></div></div>
      <div class="preview-skills">${skillCards.map(skill => `<article><i>${skill.icon}</i><div><small>${skill.kind} · ${skill.meta}</small><h4>${skill.name}</h4><p>${skill.text}</p></div></article>`).join("")}</div>
    </div>`;
}

function renderCardCodex() {
  const standard = deckProfiles.standard144, compact = deckProfiles.compact80;
  $("#codexDeckSummary").textContent = `${activeCardDefinitions.length}种卡牌 · 标准144张 / 精简80张`;
  const filters = [
    ["all", "全部", activeCardDefinitions.length],
    ["basic", "基础牌", activeCardDefinitions.filter(card => card.type === "basic").length],
    ["strategy", "策略牌", activeCardDefinitions.filter(card => card.type === "strategy").length],
    ["equipment", "装备牌", activeCardDefinitions.filter(card => card.type === "equipment").length]
  ];
  const countLine = recipe => filters.slice(1).map(([type, label]) => {
    const count = activeCardDefinitions.filter(card => card.type === type)
      .reduce((total, card) => total + (recipe[card.id] || 0), 0);
    return `${label}${count}`;
  }).join("、");
  $("#deckRulesCopy").textContent = `军八与次元讨伐使用144张标准牌堆（${countLine(standard)}），2V2与斗地主使用80张精简牌堆（${countLine(compact)}）。两套共用${activeCardDefinitions.length}种牌。`;
  $("#codexFilters").innerHTML = filters.map(([id, label, count]) => `<button data-codex-filter="${id}" class="${codexFilter === id ? "selected" : ""}" aria-pressed="${codexFilter === id}">${label}<span>${count}</span></button>`).join("");
  const cards = activeCardDefinitions.filter(card => codexFilter === "all" || card.type === codexFilter);
  if (!cards.some(card => card.id === selectedCodexCard)) selectedCodexCard = cards[0]?.id;
  $("#codexGrid").innerHTML = cards.map(card => `<button class="codex-card ${selectedCodexCard === card.id ? "selected" : ""}" data-codex-card="${card.id}" style="--card:${cardColorMap[card.color] || "#aaa"}" aria-pressed="${selectedCodexCard === card.id}">
    ${artMarkup(card, "codex-art", `${card.name}卡面`)}
    <span class="codex-card-copy"><small>${cardTypeLabels[card.type]}</small><b>${card.name}</b><em>${standard[card.id]}/${compact[card.id]}</em></span>
  </button>`).join("");
  renderCodexDetail(selectedCodexCard);
}

function renderCodexDetail(cardId) {
  const card = cardDefinitions[cardId];
  if (!card) return;
  const tags = cardTags(card);
  $("#codexDetail").style.setProperty("--card", cardColorMap[card.color] || "#aaa");
  $("#codexDetail").innerHTML = `${artMarkup(card, "codex-detail-art", `${card.name}卡面`)}
    <div class="codex-detail-copy"><span class="codex-glyph">${card.icon}</span><p class="eyebrow">${cardTypeLabels[card.type]}</p><h3>${card.name}</h3><div class="codex-tags">${tags.map(tag => `<span>${tag}</span>`).join("")}</div><p>${cardRuleText(card)}</p></div>`;
}

modeList.addEventListener("click", event => {
  const card = event.target.closest("[data-mode]");
  if (!card) return;
  selectedMode = card.dataset.mode;
  renderLobby();
});

characterList.addEventListener("click", event => {
  const card = event.target.closest("[data-character]");
  if (!card) return;
  selectedCharacter = card.dataset.character;
  renderLobby();
});

characterList.addEventListener("mouseover", event => {
  const card = event.target.closest("[data-character]");
  if (card) renderCharacterPreview(card.dataset.character);
});
characterList.addEventListener("focusin", event => {
  const card = event.target.closest("[data-character]");
  if (card) renderCharacterPreview(card.dataset.character);
});
characterList.addEventListener("mouseleave", () => renderCharacterPreview(selectedCharacter));

$("#startButton").addEventListener("click", startGame);
$("#backButton").addEventListener("click", returnLobby);
$("#rulesButton").addEventListener("click", () => rulesDialog.showModal());
$("#cardCodexButton").onclick = () => {
  try { cardCodexDialog.showModal(); }
  catch { cardCodexDialog.setAttribute("open", ""); }
};
$("#gameRulesButton").addEventListener("click", () => rulesDialog.showModal());
document.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => $("#" + button.dataset.close).close()));
$("#codexFilters").addEventListener("click", event => {
  const button = event.target.closest("[data-codex-filter]");
  if (!button) return;
  codexFilter = button.dataset.codexFilter;
  renderCardCodex();
});
$("#codexGrid").addEventListener("click", event => {
  const button = event.target.closest("[data-codex-card]");
  if (!button) return;
  selectedCodexCard = button.dataset.codexCard;
  renderCardCodex();
});

function startGame() {
  if (selectedMode === "landlord1v2") {
    const random = createSeededRandom(createRandomSeed());
    landlordAuction = { ...createLandlordAuction(selectedCharacter, random), random, battleSeed: createRandomSeed() };
    landlordDialog.showModal();
    advanceLandlordAuction();
    return;
  }
  launchMatch({ modeId: selectedMode, humanCharacterId: selectedCharacter,
    ...(selectedMode === "raid" ? { bossId: selectedBoss, difficulty: selectedDifficulty } : {}) });
}

function advanceLandlordAuction() {
  const auction = landlordAuction;
  while (!auction.result && auction.currentSeat !== 0) {
    submitLandlordBid(auction, chooseLandlordAiBid(auction, auction.random));
  }
  const result = auction.result;
  const order = Array.from({ length: 3 }, (_, i) => (auction.startSeat + i) % 3);
  $("#landlordAuctionSeats").innerHTML = order.map(seat => {
    const character = getCharacter(auction.characterIds[seat]);
    const action = auction.bidLog.find(entry => entry.seat === seat);
    const isLandlord = result?.landlordSeat === seat;
    const status = action ? (action.bid ? `叫${action.bid}分` : "过牌")
      : result ? "未叫分" : auction.currentSeat === seat ? "轮到叫分" : "等待叫分";
    return `<li class="landlord-auction-seat${isLandlord ? " landlord-winner" : ""}${auction.currentSeat === seat ? " bidding" : ""}" data-auction-seat="${seat}">
      <img src="${portraitPath(character.id)}" alt="" draggable="false">
      <div><span>${seat === 0 ? "你" : `${seat + 1}号位 · AI`}</span><strong>${character.name}</strong>
      <small>${character.role} · 体力 ${character.hp}</small><b>${status}${result ? (isLandlord ? " · 地主" : " · 联军") : ""}</b></div>
    </li>`;
  }).join("");
  $("#landlordAuctionSummary").textContent = result
    ? `${auction.highBid ? "" : "全员过牌。"}${getCharacter(result.characterIds[result.landlordSeat]).name}以${result.bid}分成为地主 · 起手多拿${landlordStartingBonus(result.bid)}张`
    : auction.highBid ? `当前最高 ${auction.highBid} 分，请过牌或加价。` : "轮到你叫分。叫高分更容易抢到地主，额外起手牌也会减少。";
  $("#landlordBidOptions").innerHTML = landlordBidOptions(auction).map(bid => `<button class="ghost-button" type="button" data-landlord-bid="${bid}">${bid ? `${bid}分 · 起手+${landlordStartingBonus(bid)}` : "过牌"}</button>`).join("");
  $("#landlordAuctionStart").classList.toggle("hidden", !result);
  (result ? $("#landlordAuctionStart") : $("#landlordBidOptions button"))?.focus({ preventScroll: true });
}

$("#landlordBidOptions").addEventListener("click", event => {
  const button = event.target.closest("[data-landlord-bid]");
  if (button && landlordAuction?.currentSeat === 0 && submitLandlordBid(landlordAuction, Number(button.dataset.landlordBid))) advanceLandlordAuction();
});
$("#landlordAuctionStart").addEventListener("click", () => {
  const result = landlordAuction?.result;
  if (result) launchMatch({ modeId: "landlord1v2", humanCharacterId: result.characterIds[0], landlord: result }, landlordAuction.battleSeed);
});
landlordDialog.addEventListener("close", () => {
  if (!landlordDialog.open) landlordAuction = null;
});

function launchMatch(config, seed) {
  clearTimeout(aiTimer);
  lastMode = config;
  engine = new GameEngine({ ...config, random: seed === undefined ? Math.random : createSeededRandom(seed) }).setup();
  if (landlordDialog.open) landlordDialog.close();
  previousHp = new Map(engine.players.map(player => [player.id, player.hp]));
  selectedCard = null;
  selectingSignature = false;
  selectingActive = false;
  discardSelection = new Set();
  activeDiscardPromptId = null;
  inspectedPlayerId = null;
  inspectedCardUid = null;
  identityPredictions = new Map();
  if (discardDialog.open) discardDialog.close();
  if (choiceDialog.open) choiceDialog.close();
  if (playerDetailDialog.open) playerDetailDialog.close();
  if (cardDetailDialog.open) cardDetailDialog.close();
  setBattlePanel(null);
  lobby.classList.add("hidden");
  game.classList.remove("hidden");
  renderGame();
  continueFlow();
}

function returnLobby() {
  clearTimeout(aiTimer);
  viewedAdvice = null;
  adviceToLocate = null;
  assistantOpener = null;
  if (battleAssistantDialog.open) battleAssistantDialog.close();
  clearAdviceLocation();
  if (resultDialog.open) resultDialog.close();
  if (responseDialog.open) responseDialog.close();
  if (discardDialog.open) discardDialog.close();
  if (choiceDialog.open) choiceDialog.close();
  inspectedPlayerId = null;
  if (playerDetailDialog.open) playerDetailDialog.close();
  inspectedCardUid = null;
  if (cardDetailDialog.open) cardDetailDialog.close();
  engine = null;
  previousHp = new Map();
  discardSelection = new Set();
  activeDiscardPromptId = null;
  inspectedPlayerId = null;
  identityPredictions = new Map();
  setBattlePanel(null);
  game.classList.add("hidden");
  lobby.classList.remove("hidden");
}

function continueFlow(delay = 520) {
  clearTimeout(aiTimer);
  if (!engine || engine.winner) return showResult();
  if (playerDetailDialog.open || cardDetailDialog.open || battleAssistantDialog.open) return;
  if (engine.pendingChoice) return showChoice();
  if (engine.pendingDiscard) return showDiscard();
  if (engine.pendingResponse) return showResponse();
  if (openBattlePanel) return;
  if (engine.advancePastEliminatedCurrent()) {
    renderGame();
    return continueFlow(delay);
  }
  const current = engine.player(engine.currentPlayerId);
  if (!current?.human) aiTimer = setTimeout(runAI, delay / aiSpeed);
}

function runAI() {
  if (openBattlePanel || battleAssistantDialog.open || playerDetailDialog.open || cardDetailDialog.open) return;
  if (!engine || engine.winner || engine.pendingResponse || engine.pendingDiscard || engine.pendingChoice) return continueFlow();
  const current = engine.player(engine.currentPlayerId);
  if (!current || current.human) return;
  const result = engine.aiStep(current.id);
  renderGame();
  if (engine.pendingResponse || engine.pendingDiscard || engine.pendingChoice || engine.winner) return continueFlow();
  if (result.acted) continueFlow(430);
  else {
    engine.endTurn(current.id);
    renderGame();
    continueFlow(620);
  }
}

function renderGame(keepAdvice = false) {
  if (!engine) return;
  const previousAdvice = keepAdvice ? locatedAdvice : null;
  clearAdviceLocation();
  const inferredDamage = engine.players.map(player => ({
    playerId: player.id,
    amount: Math.max(0, (previousHp.get(player.id) ?? player.hp) - player.hp)
  })).filter(event => event.amount > 0);
  const queuedDamage = (engine.consumeVisualEvents?.() || []).filter(event => event.type === "damage");
  const damageByPlayer = new Map();
  for (const event of queuedDamage) damageByPlayer.set(event.playerId, (damageByPlayer.get(event.playerId) || 0) + event.amount);
  for (const event of inferredDamage) if (!damageByPlayer.has(event.playerId)) damageByPlayer.set(event.playerId, event.amount);
  const damageEvents = [...damageByPlayer].map(([playerId, amount]) => ({ playerId, amount }));
  const human = engine.players.find(player => player.human);
  const current = engine.player(engine.currentPlayerId);
  $("#modeName").textContent = engine.landlord
    ? `${engine.mode.name} · 你是${engine.roleOf(human).name}`
    : `${engine.mode.name} · ${engine.mode.label}`;
  if (engine.raid) $("#modeName").textContent = "次元讨伐 · " + engine.raid.level.name;
  $("#roundTitle").textContent = `第 ${engine.round} 轮`;
  $("#phaseText").textContent = engine.winner ? "对局结束" : engine.pendingStrategySequence ? `${engine.pendingStrategySequence.cardName}结算中` : engine.pendingChoice ? "等待战术决策" : engine.pendingDiscard ? "你的弃牌阶段" : current?.human ? "你的出牌阶段" : `${engine.nameOf(current)}正在行动`;
  $("#turnOwner").textContent = current ? `${engine.nameOf(current)}的回合` : "等待对局";
  $("#turnHint").textContent = getTurnHint(current, human);
  $("#turnMark").textContent = engine.characterOf(current)?.glyph || "界";
  $("#deckCount").textContent = engine.deck.length;
  $("#discardCount").textContent = engine.discard.length;
  const quota = $("#landlordAttackQuota");
  quota.classList.toggle("hidden", current?.roleId !== "landlord");
  if (current?.roleId === "landlord") quota.textContent = `突击 ${current.attacksUsed}/${current.attackLimit}`;

  for (const player of engine.players) if (player.revealed || !player.alive) identityPredictions.delete(player.id);
  const targetIds = getActiveTargets();
  const card = human.hand.find(item => item.uid === selectedCard);
  $("#cancelTarget").hidden = !selectedCard && !selectingActive && !selectingSignature;
  $("#previewButton").hidden = !targetIds.some(id => id !== human.id) || !["attack", "adapt"].includes(card?.id);
  $(".arena-center").classList.toggle("aiming", !$("#cancelTarget").hidden);
  $("#opponents").dataset.players = engine.mode.playerCount;
  const intent = engine.raid ? `<button class="raid-intent" style="--boss:${engine.raid.boss.color}" data-inspect-player="p2" type="button"><b>阶段 ${engine.raid.phase}/3 · 首领预告　›</b><span>${raidIntent(engine)}</span></button>` : "";
  $("#opponents").innerHTML = intent + engine.players.filter(player => !player.human).map(player => playerCardTemplate(player, targetIds.includes(player.id))).join("");
  const handScroll = $(".hand")?.scrollLeft || 0;
  $("#playerArea").innerHTML = playerAreaTemplate(human);
  $(".self-summary").classList.toggle("self-target", targetIds.includes(human.id));
  if (engine.legacy05) $("#modeName").textContent += " · 旧局 0.5";
  if (engine.landlord) $(".self-summary h3").insertAdjacentHTML("afterend", `<small class="self-role-tag">${engine.roleOf(human).name}</small>`);
  $(".hand").scrollLeft = handScroll;
  renderIntel(human);
  renderLog();
  bindDynamicEvents();
  if (previousAdvice && sameBattleAdvice(previousAdvice, readBattleAdvice())) highlightBattleAdvice(previousAdvice, false);
  if (playerDetailDialog.open && inspectedPlayerId) renderPlayerDetail(inspectedPlayerId);
  previousHp = new Map(engine.players.map(player => [player.id, player.hp]));
  playDamageEffects(damageEvents);
}

function playDamageEffects(events) {
  for (const { playerId, amount } of events) {
    const card = document.querySelector(`[data-player="${playerId}"]`);
    if (!card) continue;
    card.classList.remove("taking-damage");
    void card.offsetWidth;
    card.classList.add("taking-damage");
    const number = document.createElement("span");
    number.className = "damage-number";
    number.textContent = `-${amount}`;
    number.setAttribute("aria-label", `受到${amount}点伤害`);
    card.append(number);
    window.setTimeout(() => {
      card.classList.remove("taking-damage");
      number.remove();
    }, 900);
  }
}

function getTurnHint(current, human) {
  if (engine.pendingStrategySequence) {
    const sequence = engine.pendingStrategySequence;
    if (sequence.kind === "mass") return `${sequence.cardName} · ${engine.nameOf(sequence.currentTargetId)}响应 · 剩余${sequence.remaining}名`;
    return `${sequence.cardName} · ${engine.nameOf(sequence.currentTargetId)}进行第${sequence.current}次交锋`;
  }
  if (engine.pendingChoice) return engine.pendingChoice.title;
  if (engine.pendingDiscard) return `弃牌阶段 · 请选择${engine.pendingDiscard.count}张手牌`;
  if (!current?.human) return "战术 AI 正在思考";
  if (selectingSignature) return "已选择招牌技 · 点击发光目标";
  if (selectingActive) return "已选择主动技 · 点击发光目标";
  if (selectedCard) {
    const card = human.hand.find(item => item.uid === selectedCard);
    return card ? `已选择【${card.name}】 · 点击发光目标` : "点击手牌选择行动";
  }
  return "点击手牌选择行动";
}

function playerCardTemplate(player, targetable = false) {
  const source = engine.player(engine.currentPlayerId);
  const preview = targetable && selectedCard && previewStrike(engine, source, player, source.hand.find(c => c.uid === selectedCard));
  const character = engine.characterOf(player), role = engine.roleOf(player);
  const showRole = player.revealed || engine.mode.id === "ranked2v2" || !player.alive;
  const prediction = engine.mode.id === "classic8" && !showRole ? identityPredictions.get(player.id) : null;
  const shownRole = showRole ? role : prediction ? roles[prediction] : null;
  const identityLabel = showRole ? role.name : prediction ? `预测·${roles[prediction].name}` : "身份?";
  const equipment = player.equipment;
  const plots = engine.getVisiblePlots(engine.players.find(item => item.human)?.id, player.id);
  const chessMarks = engine.players.filter(owner => owner.chessTargetId === player.id).length;
  const position = tableSeatPosition(engine.mode.playerCount, player.seat);
  return `<article class="player-card ${player.roleId === "boss" ? "raid-seat" : ""} ${player.id === engine.currentPlayerId ? "current" : ""} ${targetable ? "targetable" : ""} ${engine.pendingStrategySequence?.currentTargetId === player.id ? "strategy-focus" : ""} ${!player.alive ? "dead" : ""}" data-player="${player.id}" style="--char:${character.color};--role-color:var(--${shownRole?.color || "muted"});--seat-x:${position.x}%;--seat-y:${position.y}%">
    <span class="portrait" data-glyph="${character.glyph}"><img data-portrait src="${portraitPath(character.id)}" alt="${character.name}立绘">${bleachFormBadge(player)}</span>${demonStatusBadges(player)}<span class="seat">${player.seat + 1}</span><span class="identity-dot ${prediction ? "predicted" : ""}">${identityLabel}</span>${player.id === engine.currentPlayerId ? `<span class="turn-badge">行动中</span>` : ""}${targetable ? `<span class="target-badge">${preview ? preview.cancelled ? "凪抵消" : `需${preview.guards}防 · 伤${preview.loss}` : "可选择"}</span>` : ""}
    <h4>${character.name} ${dreamBadge(player, character)}</h4>
    <div class="stat-row"><span>♥ ${player.hp}/${player.maxHp}</span><span>牌 ${player.hand.length}</span></div>
    ${hpPips(player, "seat-hp")}
    ${player.roleId === "boss" ? `<span class="boss-shield">盾 ${player.shield}</span>` : `<div class="energy-bar" style="--value:${player.energy / player.maxEnergy * 100}%"><i></i></div>`}
    <div class="equipment-mini"><i class="${equipment.weapon ? "on" : ""}">刃</i><i class="${equipment.armor ? "on" : ""}">甲</i><i class="${equipment.charm ? "on" : ""}">核</i>${player.poison ? `<i class="on">毒${player.poison}</i>` : ""}${plots.length ? `<i class="on plot-count">伏${plots.length}</i>` : ""}${player.specialCards.length ? `<i class="on special-count">术${player.specialCards.length}</i>` : ""}${player.sealedCards.length ? `<i class="on sealed-count">封${player.sealedCards.length}</i>` : ""}${chessMarks ? `<i class="on chess-count">棋</i>` : ""}</div>
    <button type="button" class="player-detail-button" data-inspect-player="${player.id}" aria-label="查看${character.name}的技能与状态" title="查看技能与状态">详情</button>
  </article>`;
}

function playerAreaTemplate(player) {
  const character = engine.characterOf(player);
  const isTurn = engine.currentPlayerId === player.id && !engine.winner;
  const canPlayHand = isTurn && !engine.pendingResponse && !engine.pendingDiscard && !engine.pendingChoice;
  const hand = (handSorted ? sortedHand(player.hand) : player.hand).map(card => {
    const selected = selectedCard === card.uid;
    return `<div class="hand-card-shell ${selected ? "selected" : ""} ${canPlayHand ? "playable" : ""}" style="--card:${cardColorMap[card.color] || "#aaa"}">
      <button type="button" class="hand-card ${selected ? "selected" : ""} ${card.responseOnly ? "response-only" : ""}" data-card="${card.uid}" ${!canPlayHand ? "disabled" : ""}>
        ${artMarkup(card, "hand-art")}
        <span class="hand-icon">${card.icon}</span><span class="card-type">${card.type === "basic" ? "基础" : card.type === "strategy" ? "策略" : "装备"}</span>
        <span class="hand-copy"><h4>${card.name}</h4><p>${card.description}</p></span>
      </button>
      <button type="button" class="card-detail-trigger hand-detail-trigger" data-card-detail="${card.uid}" aria-label="放大查看${card.name}" title="查看完整规则">⌕</button>
    </div>`;
  }).join("");
  const slots = [
    ["weapon", "武器", "刃", "攻击距离 +1"],
    ["armor", "防具", "甲", "每轮首次攻击伤害 -1"],
    ["charm", "饰品", "核", "回合额外获得1能量"]
  ];
  const equipment = slots.map(([slot, label, icon, fallback]) => {
    const item = player.equipment[slot];
    return `<div class="self-equip-slot ${item ? "equipped" : ""}"><i>${icon}</i><span><small>${label}</small><b>${item?.name || "未装备"}</b><em>${item?.description || fallback}</em></span></div>`;
  }).join("");
  const plots = engine.getVisiblePlots(player.id, player.id);
  const plotTray = plots.length ? `<div class="self-plots">${plots.map(plot => `<span title="${plot.card.name} → ${engine.nameOf(plot.targetId)}"><i>${plot.card.icon}</i><b>${plot.card.name}</b></span>`).join("")}</div>` : "";
  const specialTray = player.specialCards.length || player.sealedCards.length ? `<div class="self-specials">${player.specialCards.map(item => item.kind === "lie" ? `<span class="lie" title="未知谎言 → ${engine.nameOf(item.targetId)}"><i>谎</i><b>未知谎言</b></span>` : `<span title="${item.kind === "clone" ? "影分身" : "百豪牌"} · ${item.card.name}"><i>${item.kind === "clone" ? "分" : "印"}</i><b>${item.card.name}</b></span>`).join("")}${player.sealedCards.map(item => `<span class="sealed" title="被月读封存：${item.card.name}"><i>封</i><b>${item.card.name}</b></span>`).join("")}</div>` : "";
  return `<div class="self-summary ${engine.pendingStrategySequence?.currentTargetId === player.id ? "strategy-focus" : ""}" data-player="${player.id}" style="--char:${character.color}"><span class="mini-avatar" data-glyph="${character.glyph}"><img data-portrait src="${portraitPath(character.id)}" alt="${character.name}立绘">${bleachFormBadge(player)}</span><div><h3>${character.name} ${dreamBadge(player, character)}</h3><span class="self-demon-status">${demonStatusBadges(player)}</span><p>${character.series} · ${character.role}</p><span class="stat-row"><b>♥ ${player.hp}/${player.maxHp}</b><b>◆ ${player.energy}/${player.maxEnergy}</b><b>牌 ${player.hand.length}/${engine.handLimit(player.id)}</b></span>${hpPips(player, "self-hp")}</div><button type="button" class="self-detail-button" data-inspect-player="${player.id}" aria-label="查看自己的状态与技能">状态与技能</button></div><div class="self-equipment">${equipment}</div>${plotTray}${specialTray}<div class="hand">${hand || `<p style="color:var(--muted);font-size:11px">暂无手牌</p>`}</div>`;
}

function playerStatusItems(player) {
  const items = getBleachStatuses(engine, player.id);
  const add = (label, text, tone = "") => items.push({ label, text, tone });
  if (!player.alive) add("已退场", "该角色已离开战局", "danger");
  else if (player.roleId === "boss") add("首领机制", "按轮初预告发动技能攻击，手牌主要用于响应。", "active");
  else if (player.id === engine.currentPlayerId) add("行动中", `本回合攻击 ${player.attacksUsed}/${player.attackLimit}`, "active");
  else add("存活", "等待自己的行动回合", "normal");
  if (player.shield > 0) add("护盾", `可抵消 ${player.shield} 点伤害`, "buff");
  if (player.turnFlags.landlordPress) add("地主攻势", "本回合下一次普通突击额外需要1张防御", "buff");
  if (player.poison > 0) add("毒素", `${player.poison}层，回合结束失去体力`, "danger");
  if (player.frozenDraw > 0) add("冻结", `下回合少摸 ${player.frozenDraw} 张牌`, "danger");
  if (engine.riftCollapseActive) add("裂隙收束", "第40轮起回合结束失去1点体力（绕过护盾与减伤）", "danger");
  if (player.skipOffense) add("白霞罚", "本回合不能使用攻击和策略牌", "danger");
  if (player.dying) add("重伤", "正在等待其他角色救援", "danger");
  if (player.signatureLocked > 0) add("招牌技封存", "直到下个回合结束无法释放", "danger");
  if (player.contractHpLoss > 0) add("爆发契约", `下回合结束失去 ${player.contractHpLoss} 体力`, "danger");
  if (player.rangeInfinite) add("无限距离", "本回合攻击距离无限", "buff");
  if (player.turnFlags.rangeBonus) add("距离强化", `本回合攻击距离 +${player.turnFlags.rangeBonus}`, "buff");
  if (player.turnFlags.nextAttackPoison) add("毒刃涂布", "下一次攻击附加毒素", "buff");
  if (player.turnFlags.supportCounter) add("援护反击", "下一次普通突击无视距离并额外需要1张防御；魔神风脚不可介入", "buff");
  if (player.turnFlags.nextAttackBonus) {
    const attackBuffNames = { naruto: "影分身蓄势", sakura: "怪力蓄势", itachi: "月读前兆", kakashi: "复制强化", yuji: "径庭拳蓄势" };
    add(attackBuffNames[player.characterId] || "攻击强化", "下一次攻击伤害 +1", "buff");
  }
  if (player.turnFlags.nextAttackIgnoreArmor) add("月读前兆", "下一次攻击忽略防护装甲", "buff");
  if (player.turnFlags.copyNoIntervene) add("战术判断", "下一次策略牌的目标不能被强制介入", "buff");
  if (player.turnFlags.activeUsed && player.id === engine.currentPlayerId) add("主动技", "本回合已发动", "used");
  if (player.equipment.armor) add("防具", player.armorReady ? "本轮减伤尚未触发" : "本轮减伤已经触发", player.armorReady ? "buff" : "used");
  if (player.roundFlags.sandShield) add("砂之盾", "本轮已经触发", "used");
  if (player.roundFlags.observation) add("见闻色", "本轮已经检定", "used");
  if (player.roundFlags.infinity) add("无下限", "本轮已经触发", "used");
  if (player.roundFlags.substitute) add("替代防御", "本轮已经使用", "used");
  if (player.roundFlags.diagnosis) add("诊断", "本轮已经触发", "used");
  if (player.roundFlags.resolve) add("不屈容器", "本轮已经触发", "used");
  if (player.roundFlags.cover) add("战术掩护", "本轮已经触发", "used");
  if (player.roundFlags.jinbeGuard) add("侠义", "本轮已经使用", "used");
  if (player.roundFlags.damageEnergy) add("造成伤害能量", "本轮奖励已经获得", "used");
  if (player.roundFlags.hurtEnergy) add("受到伤害能量", "本轮奖励已经获得", "used");
  if (player.roundFlags.foresight) add("战术预读", "本轮行动后移效果已经触发", "used");
  if (player.roundFlags.chessPressure) add("影缝压力", "本轮的弃牌检定已经触发", "used");
  if (player.roundFlags.copyRecovery) add("查克拉回收", "本轮已经从拷贝牌获得能量", "used");
  if (player.turnFlags.shadowNeckTarget) add("影首缚颈", `下一次对${engine.nameOf(player.turnFlags.shadowNeckTarget)}的攻击无视距离且伤害+1`, "buff");
  if (player.turnFlags.activeUsed) add("主动技", "本回合已经发动", "used");
  else if (player.roleId !== "boss" && player.id === engine.currentPlayerId) add("主动技", "本回合尚未发动", "buff");
  if (player.plots.length) add("伏笔区", `${player.plots.length}/2 张暗置策略`, "buff");
  const clone = player.specialCards.find(item => item.kind === "clone");
  const seals = player.specialCards.filter(item => item.kind === "byakugo");
  if (clone) add("影分身", `由【${clone.card.name}】构成，可作为应变防御`, "buff");
  if (seals.length) add("百豪牌", `${seals.length}/2 · ${seals.map(item => cardTypeLabels[item.card.type]).join("、")}`, "buff");
  if (player.byakugoMode) add("百豪之术", "保护范围为全场，各类别首次解放后返回手牌", "buff");
  if (player.chessTargetId) add("棋子", `当前标记：${engine.nameOf(player.chessTargetId)}`, "buff");
  if (player.swapMarkedId) add("天手力追猎", `已标记：${engine.nameOf(player.swapMarkedId)}`, "buff");
  if (player.sandMarkedBy) add("砂瀑追葬", `被${engine.nameOf(player.sandMarkedBy)}标记；其下一次攻击无视距离且伤害+1`, "danger");
  if (player.scoutedTargetId) add("白眼锁定", `正在洞察：${engine.nameOf(player.scoutedTargetId)}`, "buff");
  const scoutedBy = engine.players.find(owner => owner.scoutedTargetId === player.id && owner.alive);
  if (scoutedBy) add("被白眼锁定", `${engine.nameOf(scoutedBy)}正在洞察你的手牌与伏笔`, "danger");
  if (player.toadBindTargetId) add("蛤蟆口束缚", `已束缚：${engine.nameOf(player.toadBindTargetId)}，其首次攻击或策略牌须弃1张牌`, "danger");
  const toadBinder = engine.players.find(owner => owner.alive && owner.characterId === "jiraiya" && owner.toadBindTargetId === player.id);
  if (toadBinder) add("被蛤蟆束缚", `${engine.nameOf(toadBinder)}的束缚尚未触发`, "danger");
  if (player.sageMarks) add("仙术印", `${player.sageMarks}/2 · 攻击距离+1${player.sageResonance ? " · 下一次攻击伤害+1且忽略防具" : ""}`, "buff");
  if (player.sageResonance) add("仙术共鸣", "下一次攻击伤害+1并忽略防护装甲，结算后消耗", "buff");
  if (player.curseSeal) add("咒印实验", `下一张${{ basic: "基础", strategy: "策略", equipment: "装备" }[player.curseSeal.type]}牌可能被夺取`, "danger");
  if (player.curseResearchType) add("禁术研究", `研究${{ basic: "基础牌", strategy: "策略牌", equipment: "装备牌" }[player.curseResearchType]}；使用同类牌时获得1点能量`, "buff");
  const copies = player.hand.filter(card => card._copiedBy === player.id).length;
  const spoils = player.hand.filter(card => card._curseSpoil === player.id).length;
  if (copies) add("拷贝牌", `${copies}张，将在本回合结束时消散`, "buff");
  if (spoils) add("实验牌", `${spoils}张，可供蛇蜕或不尸转生使用`, "buff");
  const markedBy = engine.players.filter(owner => owner.chessTargetId === player.id);
  if (markedBy.length) add("被落子", `被${markedBy.map(owner => engine.nameOf(owner)).join("、")}标记`, "danger");
  if (player.sealedCards.length) add("月读封存", `${player.sealedCards.length}张手牌暂时离开手牌区`, "danger");
  const viewerId = engine.players.find(item => item.human)?.id;
  const visible = engine.getVisibleDemonSlayerState(viewerId, player.id);
  if (visible.breathReady) add("呼吸态", "可用于强化下一次规定技能或突击；至下次自己回合结束", "buff");
  if (visible.bloodFlame) add("爆血印", "1枚；可用于再生或爆血净化，二者互斥", "buff");
  if (visible.scentTargetId) add("嗅觉追迹", `破绽目标：${engine.nameOf(visible.scentTargetId)}${visible.scentCardName ? ` · 私查牌：${visible.scentCardName}` : ""}`, "buff");
  if (visible.scentMarkedBy) add("破绽", `被${engine.nameOf(visible.scentMarkedBy)}追迹；下次普通突击额外需要1张防御`, "danger");
  if (visible.rageTargetId) add("兽之怒", `已锁定${engine.nameOf(visible.rageTargetId)}`, "buff");
  if (visible.compassTargetId) add("罗针", `已锁定${engine.nameOf(visible.compassTargetId)}；双方攻击距离视为1${visible.compassDefended ? " · 已完成防御蓄势" : ""}`, "buff");
  if (visible.compassMarkedBy) add("罗针锁定", `被${engine.nameOf(visible.compassMarkedBy)}锁定`, "danger");
  if (visible.bloodMarkTargetId) add("血印", `目标：${engine.nameOf(visible.bloodMarkTargetId)}；其下一张完成结算的非响应牌后中毒`, "buff");
  if (visible.bloodMarkedBy) add("血液烙印", `被${engine.nameOf(visible.bloodMarkedBy)}标记；下一张完成结算的非响应牌后中毒`, "danger");
  if (visible.stillWaterGuardOwnerId) add("静水护形", `由${engine.nameOf(visible.stillWaterGuardOwnerId)}保护；下次未完全防住的普通突击伤害-1`, "buff");
  if (visible.deadCalmOwnerId) add("拾壹之型·凪", `由${engine.nameOf(visible.deadCalmOwnerId)}布置；可取消下一次攻击`, "buff");
  if (visible.flameGuardOwnerId) add("炎柱守护", `由${engine.nameOf(visible.flameGuardOwnerId)}保护；下次单目标普通突击可转移`, "buff");
  if (visible.nezukoAidOwnerId) add("护人本能", `由${engine.nameOf(visible.nezukoAidOwnerId)}援护；需要补防时可弃基础牌提供1张防御`, "buff");
  return items;
}

function plotTimingLabel(plot) {
  if (plot.effect === "checkmateTrap") return "公开 · 下一张非响应牌使用前触发";
  if (plot.isFalse) return "虚假伏笔 · 你的下回合开始时返回手牌";
  if (plot.effect === "delayedCast") return "你的下回合开始时触发";
  if (plot.effect === "echoScript") return plot.armed ? "本回合首张基础牌后触发" : "你的下回合生效，回合结束时到期";
  return "持续至你的下回合开始";
}

function plotRuleText(plot) {
  if (plot.effect === "checkmateTrap") return "目标下一次尝试使用非响应牌时，取消该牌并立即结束其出牌阶段。";
  if (plot.isFalse) return "由非伏笔牌伪装而成；被反制时鼬获得能量，未被反制则在鼬下回合开始时返回手牌。";
  return cardRuleText(plot.card);
}

function openPlayerDetail(playerId) {
  if (!engine?.player(playerId)) return;
  clearTimeout(aiTimer);
  inspectedPlayerId = playerId;
  renderPlayerDetail(playerId);
  if (!playerDetailDialog.open) playerDetailDialog.showModal();
}

function renderPlayerDetail(playerId) {
  const player = engine?.player(playerId);
  if (!player) return;
  const character = engine.characterOf(player), role = engine.roleOf(player);
  const human = engine.players.find(item => item.human);
  const showRole = player.human || player.revealed || engine.mode.id === "ranked2v2" || !player.alive;
  const distance = player.alive && human?.alive ? engine.distance(human.id, player.id) : Infinity;
  const attackRange = player.alive ? engine.attackRange(player.id) : 0;
  const skills = player.roleId === "boss" ? character.skills.map((skill,i) => ({
    ...skill, icon: i + 1, kind: "首领招式", meta: engine.raid.phase === i + 1 ? "当前阶段" : "阶段 " + (i + 1)
  })) : characterSkillEntries(character, engine.activeSkillOf(player.id));
  if (player.roleId === "landlord") {
    skills.push({ name: "攻守切换", icon: "势", kind: "地主专属", meta: "1 能量 · 每回合一次", text: landlordStanceText });
  }
  const statuses = playerStatusItems(player);
  if (player.roleId === "boss") statuses.unshift({ tone: "danger", label: "本轮预告 · " + engine.raid.level.name, text: raidIntent(engine) });
  const availability = player.human ? {
    active: getSkillAvailability(engine, player.id, "active"),
    signature: getSkillAvailability(engine, player.id, "signature"),
    stance: player.roleId === "landlord" ? getSkillAvailability(engine, player.id, "stance") : null
  } : {};
  const equipmentSlots = [
    ["weapon", "武器", "刃", "攻击距离 +1"],
    ["armor", "防具", "甲", "每轮首次受到的攻击伤害 -1"],
    ["charm", "饰品", "核", "回合开始额外获得1点能量"]
  ];
  const prediction = identityPredictions.get(player.id);
  const canPredict = engine.mode.id === "classic8" && !player.human && player.alive && !player.revealed;
  const predictionPanel = canPredict ? `<section class="detail-section prediction-panel">
    <div class="detail-section-heading"><div><p class="eyebrow">IDENTITY NOTE</p><h3>我的身份预测</h3></div><small>仅在本局本地记录，不影响AI与胜负</small></div>
    <div class="prediction-options">
      <button type="button" data-predict-role="unknown" class="${!prediction ? "selected" : ""}" aria-pressed="${!prediction}">未判断</button>
      ${predictionRoleIds.map(roleId => `<button type="button" data-predict-role="${roleId}" class="${prediction === roleId ? "selected" : ""}" style="--prediction:var(--${roles[roleId].color})" aria-pressed="${prediction === roleId}">${roles[roleId].name}</button>`).join("")}
    </div>
    <p class="prediction-hint">经典军八身份构成：1界主、2守护者、4破界者、1独行者。界主始终公开，因此不列入预测。</p>
  </section>` : "";
  const identityName = showRole ? role.name : "身份未公开";
  const identityCopy = showRole ? role.goal : "身份仍处于隐藏状态，只能根据行动和局势自行判断。";
  const viewerId = human?.id;
  const visiblePlots = engine.getVisiblePlots(viewerId, player.id);
  const plotSection = `<section class="detail-section"><div class="detail-section-heading"><div><p class="eyebrow">PLOT ZONE</p><h3>伏笔区 ${visiblePlots.length}/2</h3></div><small>${viewerId === player.id ? "你可查看自己的伏笔" : "对手伏笔保持暗置"}</small></div><div class="detail-plot-list">${visiblePlots.length ? visiblePlots.map(plot => `<article class="${plot.hidden ? "hidden-plot" : ""}"><i>${plot.hidden ? "?" : plot.card.icon}</i><div><b>${plot.hidden ? plot.name : plot.effect === "checkmateTrap" ? `将军·${plot.card.name}` : plot.isFalse ? `幻象·${plot.card.name}` : plot.card.name}</b><span>目标：${engine.nameOf(plot.targetId)}${plot.hidden ? "" : ` · ${plotTimingLabel(plot)}`}</span><p>${plot.hidden ? "名称、效果与持续时间未知" : plotRuleText(plot)}</p></div></article>`).join("") : `<p class="empty-plots">当前没有伏笔</p>`}</div></section>`;
  const specialCards = player.specialCards.map(item => item.kind === "lie" && !player.human ? ({ icon: "谎", name: "未知谎言", copy: `目标：${engine.nameOf(item.targetId)}；牌面与触发条件仅设置者可见。` }) : ({ icon: item.kind === "clone" ? "分" : item.kind === "lie" ? "谎" : "印", name: item.kind === "clone" ? `影分身·${item.card.name}` : item.kind === "lie" ? `谎言·${item.card.name}` : `百豪·${item.card.name}`, copy: item.kind === "clone" ? "可作为应变用于防御，消耗后获得1点能量。" : item.kind === "lie" ? `指定目标：${engine.nameOf(item.targetId)}；其下一张非响应牌会触发检定。` : `${cardTypeLabels[item.card.type]}：${item.card.description}` }));
  const sealedCards = player.sealedCards.map(item => ({ icon: "封", name: `月读封存·${item.card.name}`, copy: `由${engine.nameOf(item.sealedBy)}封存，直到其下回合开始。` }));
  const specialSection = specialCards.length || sealedCards.length ? `<section class="detail-section"><div class="detail-section-heading"><div><p class="eyebrow">SPECIAL ZONE</p><h3>特殊牌区</h3></div><small>均不计入手牌与手牌上限</small></div><div class="detail-special-list">${[...specialCards, ...sealedCards].map(item => `<article><i>${item.icon}</i><div><b>${item.name}</b><p>${item.copy}</p></div></article>`).join("")}</div></section>` : "";
  const canRecon = human?.characterId === "hinata" && human.scoutedTargetId === player.id && !player.human;
  const reconSection = canRecon ? `<section class="detail-section recon-section"><div class="detail-section-heading"><div><p class="eyebrow">BYAKUGAN INTEL</p><h3>白眼侦察情报</h3></div><small>锁定结束后重新隐藏</small></div><div class="recon-hand">${player.hand.length ? player.hand.map(card => `<span><i>${card.icon}</i><b>${card.name}</b><small>${cardTypeLabels[card.type]}</small></span>`).join("") : `<p class="empty-plots">目标当前没有手牌</p>`}</div></section>` : "";

  const detail = $("#playerDetailContent");
  detail.style.setProperty("--char", character.color);
  detail.style.setProperty("--detail-role", showRole ? `var(--${role.color})` : "var(--muted)");
  detail.innerHTML = `<div class="player-detail-hero">
    <div class="player-detail-portrait" data-glyph="${character.glyph}"><img data-portrait src="${portraitPath(character.id)}" alt="${character.name}立绘"></div>
    <div class="player-detail-summary">
      <p class="eyebrow">SEAT ${player.seat + 1} · ${character.series}</p>
      <div class="player-detail-title"><div><h2>${character.name}</h2><span>${character.role}</span></div><strong class="detail-identity ${showRole ? "confirmed" : "hidden-role"}">${identityName}</strong></div>
      <p class="identity-copy">${identityCopy}</p>
      <div class="detail-stat-grid">
        <article><small>体力</small><b>♥ ${player.hp}/${player.maxHp}</b></article>
        <article><small>能量</small><b>◆ ${player.energy}/${player.maxEnergy}</b></article>
        <article><small>手牌</small><b>${player.hand.length} 张</b></article>
        <article title="回合结束时，超过此数量的手牌需要弃置"><small>手牌上限</small><b>${engine.handLimit(player.id)} 张</b></article>
        <article><small>与你距离</small><b>${player.id === human?.id ? "自身" : Number.isFinite(distance) ? distance : "—"}</b></article>
        <article><small>攻击距离</small><b>${attackRange >= 99 ? "无限" : attackRange || "—"}</b></article>
      </div>
    </div>
  </div>
  <section class="detail-section">
    <div class="detail-section-heading"><div><p class="eyebrow">LIVE STATUS</p><h3>当前状态</h3></div><small>随战局实时更新</small></div>
    <div class="detail-status-list">${statuses.map(status => `<article class="${status.tone}"><b>${status.label}</b><span>${status.text}</span></article>`).join("")}</div>
  </section>
  ${character.dream ? `<section class="detail-section dream-section"><div class="detail-section-heading"><div><p class="eyebrow">DREAM TRAIL</p><h3>${character.dream.name} ${dreamBadge(player, character)}</h3></div><small>${player.dreamState?.awakened ? "已觉醒" : `进度 ${player.dreamState?.progress || 0}/3`}</small></div><p class="dream-condition">推进条件：${character.dream.conditionText}</p><p class="dream-awaken">觉醒效果：${character.dream.awakenText}</p></section>` : ""}
  ${plotSection}
  ${reconSection}
  ${specialSection}
  <section class="detail-section">
    <div class="detail-section-heading"><div><p class="eyebrow">EQUIPMENT</p><h3>装备区域</h3></div></div>
    <div class="detail-equipment-grid">${equipmentSlots.map(([slot, label, icon, fallback]) => {
      const card = player.equipment[slot];
      return `<article class="${card ? "equipped" : ""}"><i>${icon}</i><div><small>${label}</small><b>${card?.name || "未装备"}</b><p>${card?.description || fallback}</p></div></article>`;
    }).join("")}</div>
  </section>
  <section class="detail-section">
    <div class="detail-section-heading"><div><p class="eyebrow">ABILITY FILE</p><h3>角色技能</h3></div><small>${player.roleId === "boss" ? "各阶段基础效果，难度加成已计入预告" : "主动技、角色特性与招牌技"}</small></div>
    <div class="detail-skill-grid">${skills.map(skill => {
      const meta = skill.signature ? `${engine.signatureCost(player.id)} 能量 · ${targetLabels[character.signature.target] || "指定目标"}` : skill.meta;
      const status = skill.active ? availability.active : skill.signature ? availability.signature : skill.name === "攻守切换" ? availability.stance : null;
      const publicUse = status ? "" : skill.active && player.turnFlags.activeUsed ? " · 本回合已使用" : skill.signature && player.signatureLocked > 0 ? " · 当前封存" : "";
      return `<article class="${skill.active ? "active" : skill.signature ? "signature" : "passive"}"><i>${skill.icon}</i><div><small>${skill.kind} · ${meta}${publicUse}</small><b>${skill.name}</b>${skillStateMarkup(status)}<p>${skill.text}</p></div></article>`;
    }).join("")}</div>
  </section>
  ${predictionPanel}`;
}

function skillStateMarkup(status) {
  return status ? `<span class="skill-availability" data-skill-state="${status.state}">${status.reason}</span>` : "";
}

function setSkillControlStatus(element, status, readyText = "可发动") {
  element.textContent = status?.state === "ready" ? readyText : status?.reason || "";
  element.dataset.skillState = status?.state || "";
  const reason = status?.reason || "";
  element.dataset.compactState = status?.state === "ready" ? "可用" : status?.state === "uncertain" ? "待确认"
    : reason.includes("能量") ? "缺能" : reason.includes("封存") ? "封存" : reason.includes("已用") ? "已用"
      : reason.startsWith("等待") ? "等待" : status ? "受限" : "";
}

function renderIntel(human) {
  const role = engine.roleOf(human), character = engine.characterOf(human), active = engine.activeSkillOf(human.id);
  const activeState = getSkillAvailability(engine, human.id, "active");
  const signatureState = getSkillAvailability(engine, human.id, "signature");
  const stanceState = human.roleId === "landlord" ? getSkillAvailability(engine, human.id, "stance") : null;
  $("#identityCard").style.setProperty("--role-color", `var(--${role.color})`);
  $("#identityCard").innerHTML = `<small>你的身份 · ${human.revealed ? "已公开" : "未公开"}</small><h3>${role.name}</h3><p>${role.goal}</p>`;
  const privatePeeks = engine.getVisibleCardPeeks(human.id).map(peek => `<article class="skill-item"><b>本轮百花缭乱</b><p>当时看到${engine.nameOf(peek.ownerId)}的【${peek.cardName}】</p></article>`).join("");
  const landlordSkill = stanceState ? `<article class="skill-item"><b>攻守切换</b><span>地主专属</span>${skillStateMarkup(stanceState)}<p>${landlordStanceText}</p></article>` : "";
  const form = getBleachStatuses(engine, human.id).filter(status => status.tone === "buff" || status.label === "解冻").map(status => `<article class="skill-item"><b>${status.label}</b><p>${status.text}</p></article>`).join("");
  $("#skillPanel").innerHTML = landlordSkill + privatePeeks + form + characterSkillEntries(character, active).map(skill => {
    const state = skill.active ? activeState : skill.signature ? signatureState : null;
    const meta = skill.signature ? `${signatureState.cost} 能量 · ${targetLabels[character.signature.target] || "指定目标"}` : skill.meta;
    return `<article class="skill-item ${skill.active ? "clickable" : ""}"><b>${skill.name}</b><span>${skill.kind} · ${meta}</span>${skillStateMarkup(state)}<p>${skill.text}</p></article>`;
  }).join("");
  const canAct = engine.canAct(human.id);
  $("#activeSkillButton").disabled = activeState.state === "blocked";
  $("#activeSkillButton").classList.toggle("armed", selectingActive);
  $("#activeSkillButton").childNodes[0].textContent = "主动技 ";
  $("#activeSkillButton").title = active.name;
  $("#activeSkillButton").setAttribute("aria-label", `主动技：${active.name}，${active.costText}，${activeState.reason}`);
  setSkillControlStatus($("#activeSkillCost"), activeState, `可发动 · ${active.costText}`);
  const signatureCost = signatureState.cost;
  $("#signatureButton").disabled = signatureState.state === "blocked";
  $("#signatureButton").classList.toggle("armed", selectingSignature);
  $("#signatureButton").title = character.signature.name;
  $("#signatureButton").setAttribute("aria-label", `招牌技：${character.signature.name}，${signatureCost}能量，${signatureState.reason}`);
  setSkillControlStatus($("#energyCost"), signatureState, `可发动 · ${signatureCost} 能量`);
  $("#revealButton").classList.toggle("hidden", engine.mode.id === "ranked2v2" || human.roleId === "lord" || human.revealed);
  $("#revealButton").disabled = !canAct;
  const landlordButton = $("#landlordStanceButton");
  landlordButton.classList.toggle("hidden", human.roleId !== "landlord");
  landlordButton.disabled = stanceState?.state !== "ready";
  setSkillControlStatus($("#landlordStanceState"), stanceState);
  landlordButton.classList.toggle("armed", Boolean(human.turnFlags.landlordPress));
  landlordButton.title = landlordStanceText;
  const endTurnDisabled = !canAct;
  $("#endTurnButton").disabled = endTurnDisabled;
  $("#compactEndTurnButton").disabled = endTurnDisabled;
  const forecast = $("#discardForecast");
  const excess = Math.max(0, human.hand.length - engine.handLimit(human.id));
  forecast.hidden = !canAct || !excess;
  forecast.textContent = excess ? `预计弃 ${excess} 张` : "";
}

function renderLog() {
  const logs = [...engine.logs].reverse().slice(0, 45);
  $("#gameLog").innerHTML = logs.map(log => `<div class="log-item ${["damage", "event", "victory", "signature"].includes(log.type) ? log.type === "damage" ? "damage" : "event" : ""}"><time>R${log.round || 0}</time><p>${highlightNames(log.message)}</p></div>`).join("");
}

function highlightNames(text) {
  let html = text;
  for (const character of characters) html = html.replaceAll(character.name, `<strong>${character.name}</strong>`);
  return html;
}

function bindDynamicEvents() {
  document.querySelectorAll("[data-card]").forEach(button => button.addEventListener("click", () => chooseCard(button.dataset.card)));
  document.querySelectorAll("[data-inspect-player]").forEach(button => button.addEventListener("click", event => {
    event.stopPropagation();
    openPlayerDetail(button.dataset.inspectPlayer);
  }));
  document.querySelectorAll("[data-player]").forEach(card => card.addEventListener("click", () => chooseTarget(card.dataset.player)));
}

$("#playerDetailContent").addEventListener("click", event => {
  const button = event.target.closest("[data-predict-role]");
  const player = engine?.player(inspectedPlayerId);
  if (!button || !player || engine.mode.id !== "classic8" || player.revealed || !player.alive) return;
  const roleId = button.dataset.predictRole;
  if (roleId === "unknown") identityPredictions.delete(player.id);
  else if (predictionRoleIds.includes(roleId)) identityPredictions.set(player.id, roleId);
  const label = roleId === "unknown" ? "未判断" : roles[roleId].name;
  renderGame();
  showToast(`已将${engine.nameOf(player)}标记为：${label}`);
});

playerDetailDialog.addEventListener("close", () => {
  const shouldResume = Boolean(inspectedPlayerId);
  inspectedPlayerId = null;
  if (shouldResume && engine && !engine.winner) continueFlow(320);
});

function findHandCard(cardUid) {
  if (!engine) return null;
  for (const player of engine.players) {
    const card = player.hand.find(item => item.uid === cardUid);
    if (card) return card;
  }
  return null;
}

function openCardDetail(cardUid) {
  const card = findHandCard(cardUid);
  if (!card) return;
  clearTimeout(aiTimer);
  inspectedCardUid = cardUid;
  const tags = cardTags(card);
  const content = $("#cardDetailContent");
  content.style.setProperty("--card", cardColorMap[card.color] || "#aaa");
  content.innerHTML = `<div class="battle-card-detail-layout">
    ${artMarkup(card, "battle-card-detail-art", `${card.name}卡面`)}
    <div class="battle-card-detail-copy"><span class="codex-glyph">${card.icon}</span><p class="eyebrow">${cardTypeLabels[card.type]}</p><h2>${card.name}</h2><div class="codex-tags">${tags.map(tag => `<span>${tag}</span>`).join("")}</div><h3>完整规则</h3><p>${cardRuleText(card)}</p></div>
  </div>`;
  if (!cardDetailDialog.open) cardDetailDialog.showModal();
}

document.addEventListener("click", event => {
  const button = event.target.closest("[data-card-detail]");
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  openCardDetail(button.dataset.cardDetail);
});

cardDetailDialog.addEventListener("close", () => {
  const shouldResume = Boolean(inspectedCardUid);
  inspectedCardUid = null;
  if (shouldResume && engine && !engine.winner) continueFlow(320);
});

function chooseCard(uid) {
  const human = engine.players.find(player => player.human);
  const card = human.hand.find(item => item.uid === uid);
  if (card?.type === "strategy" && human.skipOffense) return showToast("本回合无法使用策略牌");
  if (card?.id === "attack" && (human.skipOffense || human.attacksUsed >= human.attackLimit)) return showToast(human.skipOffense ? "本回合无法攻击" : "本回合突击次数已用完");
  if (!card || card.responseOnly) return showToast("这张牌只能在响应窗口使用");
  selectedCard = selectedCard === uid ? null : uid;
  selectingSignature = false;
  selectingActive = false;
  if (selectedCard) {
    const targets = getActiveTargets();
    if (!targets.length) { selectedCard = null; showToast("当前没有合法目标"); }
    else if (targets.length === 1 && targets[0] === human.id) return executeCard(human.id);
  }
  renderGame(locatedAdvice?.cardUid === uid && selectedCard === uid);
}

function getActiveTargets() {
  if (!engine) return [];
  const human = engine.players.find(player => player.human);
  if (selectingSignature) return engine.getSignatureTargets(human.id);
  if (selectingActive) return engine.getActiveSkillTargets(human.id);
  if (!selectedCard) return [];
  const card = human.hand.find(item => item.uid === selectedCard);
  const targets = engine.getCardTargets(human.id, card);
  if (card?.id === "adapt" && (human.skipOffense || human.attacksUsed >= human.attackLimit)) return targets.filter(id => id === human.id);
  return targets;
}

function cancelTargeting() {
  selectedCard = null;
  selectingActive = false;
  selectingSignature = false;
  renderGame();
}

$("#cancelTarget").onclick = cancelTargeting;
$("#sortHand").onclick = () => {
  handSorted = !handSorted;
  $("#sortHand").setAttribute("aria-pressed", String(handSorted));
  $("#sortHand").textContent = handSorted ? "原序" : "理牌";
  renderGame(true);
  const card = $(".hand-card.selected");
  if (card) card.scrollIntoView({ block: "nearest", inline: "nearest" });
  else $(".hand").scrollLeft = 0;
};
$("#aiSpeed").onclick = () => {
  aiSpeed = speeds[(speeds.indexOf(aiSpeed) + 1) % speeds.length];
  $("#aiSpeed").textContent = "AI " + aiSpeed + "×";
  if (!engine.player(engine.currentPlayerId)?.human) continueFlow();
};
$("#previewButton").onclick = () => {
  const source = engine.player(engine.currentPlayerId);
  const card = source.hand.find(c => c.uid === selectedCard);
  $("#strikeList").innerHTML = getActiveTargets().filter(id => id !== source.id).map(id => {
    const p = previewStrike(engine, source, engine.player(id), card);
    return `<div class="strike-row"><strong>${engine.nameOf(id)} · 距离 ${p.distance}</strong>
      ${p.cancelled ? "凪将取消此次突击" : `<span>伤害 ${p.damage}</span><span>需要 ${p.guards} 防</span><span>盾抵 ${p.absorbed}</span><b>预计扣血 ${p.loss}</b>`}</div>`;
  }).join("");
  $("#previewDialog").showModal();
};

function chooseTarget(targetId) {
  if (!getActiveTargets().includes(targetId)) return;
  if (selectingSignature) executeSignature(targetId);
  else if (selectingActive) executeActiveSkill(targetId);
  else executeCard(targetId);
}

function executeCard(targetId) {
  const human = engine.players.find(player => player.human);
  const result = engine.playCard(human.id, selectedCard, targetId);
  if (!result.ok) showToast(result.reason);
  selectedCard = null;
  renderGame();
  continueFlow();
}

$("#signatureButton").addEventListener("click", () => {
  const human = engine.players.find(player => player.human);
  const targets = engine.getSignatureTargets(human.id);
  if (!targets.length) return showToast("当前没有合法目标");
  selectedCard = null; selectingActive = false;
  if (targets.length === 1 && targets[0] === human.id) executeSignature(human.id);
  else { selectingSignature = !selectingSignature; showToast(selectingSignature ? "请选择招牌技目标" : "已取消选择"); renderGame(selectingSignature && locatedAdvice?.kind === "signature"); }
});

function executeSignature(targetId) {
  const human = engine.players.find(player => player.human);
  const result = engine.useSignature(human.id, targetId);
  if (!result.ok) showToast(result.reason);
  selectingSignature = false;
  renderGame();
  continueFlow();
}

$("#activeSkillButton").addEventListener("click", () => {
  const human = engine.players.find(player => player.human);
  const targets = engine.getActiveSkillTargets(human.id);
  if (!targets.length) return showToast("本回合已使用，或暂不满足发动条件");
  selectedCard = null; selectingSignature = false;
  if (targets.length === 1 && targets[0] === human.id) executeActiveSkill(human.id);
  else { selectingActive = !selectingActive; showToast(selectingActive ? "请选择主动技目标" : "已取消选择"); renderGame(selectingActive && locatedAdvice?.kind === "active"); }
});

function executeActiveSkill(targetId) {
  const human = engine.players.find(player => player.human);
  const result = engine.useActiveSkill(human.id, targetId);
  if (!result.ok) showToast(result.reason);
  selectingActive = false;
  renderGame();
  continueFlow();
}

$("#revealButton").addEventListener("click", () => {
  const human = engine.players.find(player => player.human);
  const result = engine.revealRole(human.id);
  if (!result.ok) showToast(result.reason);
  renderGame();
});

$("#landlordStanceButton").addEventListener("click", () => {
  const human = engine.players.find(player => player.human);
  const result = engine.useLandlordStance(human.id);
  if (!result.ok) return showToast(result.reason);
  selectedCard = null;
  selectingSignature = false;
  selectingActive = false;
  renderGame();
  continueFlow();
});

function endHumanTurn() {
  const human = engine.players.find(player => player.human);
  selectedCard = null; selectingSignature = false; selectingActive = false;
  setBattlePanel(null);
  if (engine.endTurn(human.id)) { renderGame(); continueFlow(650); }
}

$("#endTurnButton").addEventListener("click", endHumanTurn);
$("#compactEndTurnButton").addEventListener("click", endHumanTurn);

function showDiscard() {
  const pending = engine?.pendingDiscard;
  if (!pending) return;
  const player = engine.player(pending.playerId);
  if (activeDiscardPromptId !== pending.id) {
    activeDiscardPromptId = pending.id;
    discardSelection = new Set();
  }
  const allowed = new Set(pending.allowedUids);
  $("#discardReason").textContent = pending.reason;
  $("#discardCardList").innerHTML = (handSorted ? sortedHand(player.hand) : player.hand).map(card => {
    const selectable = allowed.has(card.uid);
    const selected = discardSelection.has(card.uid);
    const locked = !selected && discardSelection.size >= pending.count;
    return `<div class="discard-card-shell" style="--card:${cardColorMap[card.color] || "#aaa"}"><button class="discard-choice ${selected ? "selected" : ""}" data-discard-card="${card.uid}" ${!selectable || locked ? "disabled" : ""}>
      ${artMarkup(card, "discard-art", `${card.name}卡面`)}
      <span class="discard-check">${selected ? "✓" : card.icon}</span><span class="discard-copy"><small>${cardTypeLabels[card.type]}</small><b>${card.name}</b><p>${card.description}</p></span>
    </button><button type="button" class="card-detail-trigger discard-detail-trigger" data-card-detail="${card.uid}" aria-label="放大查看${card.name}" title="查看完整规则">⌕</button></div>`;
  }).join("");
  $("#discardProgress").textContent = `已选 ${discardSelection.size}/${pending.count}`;
  $("#confirmDiscard").disabled = discardSelection.size !== pending.count;
  if (!discardDialog.open) discardDialog.showModal();
}

$("#discardCardList").addEventListener("click", event => {
  const button = event.target.closest("[data-discard-card]");
  if (!button || button.disabled || !engine?.pendingDiscard) return;
  const uid = button.dataset.discardCard;
  if (discardSelection.has(uid)) discardSelection.delete(uid);
  else if (discardSelection.size < engine.pendingDiscard.count) discardSelection.add(uid);
  showDiscard();
});

$("#confirmDiscard").addEventListener("click", () => {
  const pending = engine?.pendingDiscard;
  if (!pending) return;
  const result = engine.confirmDiscard(pending.playerId, [...discardSelection]);
  if (!result.ok) return showToast(result.reason);
  discardDialog.close();
  discardSelection = new Set();
  activeDiscardPromptId = null;
  renderGame();
  continueFlow(500);
});

discardDialog.addEventListener("cancel", event => event.preventDefault());

function showChoice() {
  const pending = engine?.pendingChoice;
  if (!pending) return;
  choiceDialog.querySelector("[data-battle-advice]").hidden = !["rescue", "massResponse"].includes(pending.decision?.kind);
  $("#choiceTitle").textContent = pending.title;
  $("#choiceCopy").textContent = pending.text || "请根据当前战局选择一项。";
  $("#choiceOptions").innerHTML = pending.options.map(option => `<button type="button" data-choice-value="${option.value}" class="choice-option"><b>${option.label}</b>${option.description ? `<span>${option.description}</span>` : ""}</button>`).join("");
  if (!choiceDialog.open) choiceDialog.showModal();
}

$("#choiceOptions").addEventListener("click", event => {
  const button = event.target.closest("[data-choice-value]");
  const pending = engine?.pendingChoice;
  if (!button || !pending) return;
  const result = engine.resolveChoice(pending.playerId, button.dataset.choiceValue);
  if (!result.ok) return showToast(result.reason);
  choiceDialog.close();
  renderGame();
  continueFlow(420);
});

choiceDialog.addEventListener("cancel", event => event.preventDefault());

function showResponse() {
  const response = engine.pendingResponse;
  if (!response) return;
  responseDialog.querySelector("[data-battle-advice]").hidden = !["guard", "counter", "intervene", "interveneStrategy", "fleshWhipGuard"].includes(response.type);
  const isGuard = ["guard", "fleshWhipGuard"].includes(response.type), isIntervene = ["intervene", "interveneStrategy"].includes(response.type);
  $("#responseTitle").textContent = isGuard ? "攻击即将命中" : isIntervene ? "是否强制介入？" : "策略牌即将生效";
  $("#responseCopy").textContent = isGuard ? `${engine.nameOf(response.sourceId)}的${response.type === "fleshWhipGuard" ? "肉鞭乱舞" : "攻击"}需要你打出${response.required}张防御牌。` : isIntervene ? `${engine.nameOf(response.originalTargetId)}正在成为${response.type === "interveneStrategy" ? `【${response.cardName}】` : "突击"}目标，你可以代替其承受这次结算。` : `${engine.nameOf(response.sourceId)}对你使用了【${response.cardName}】，是否打出反制？`;
  if (response.origin === "raid") {
    $("#responseTitle").textContent = engine.raid.boss.skills[engine.raid.phase - 1].name;
    $("#responseCopy").textContent = `${engine.raid.boss.name}即将造成 ${response.damage} 点伤害，打出 ${response.required} 张防御可挡下本次攻击。`;
  }
  $("#acceptResponse").textContent = isGuard ? `打出${response.required}张防御` : isIntervene ? "打出强制介入" : "打出反制";
  $("#declineResponse").textContent = isGuard ? "承受伤害" : isIntervene ? "不介入" : "让其生效";
  if (!responseDialog.open) responseDialog.showModal();
}

$("#acceptResponse").addEventListener("click", () => resolveResponse(true));
$("#declineResponse").addEventListener("click", () => resolveResponse(false));
responseDialog.addEventListener("cancel", event => event.preventDefault());
function resolveResponse(useCard) {
  responseDialog.close();
  engine.respond(useCard);
  renderGame();
  continueFlow(500);
}

function clearAdviceLocation() {
  locatedAdvice = null;
  document.querySelectorAll(".battle-advice-location").forEach(item => item.classList.remove("battle-advice-location"));
}

function closeBattleReadLayer() {
  const dialog = [playerDetailDialog, cardDetailDialog, battleAssistantDialog].find(item => item.open);
  if (!dialog) return false;
  dialog.close();
  return true;
}

function readBattleAdvice() {
  const human = engine?.players.find(item => item.human);
  return human ? getBattleAdvice(engine, human.id) : null;
}

function sameBattleAdvice(a, b) {
  return Boolean(a && b && JSON.stringify(a) === JSON.stringify(b));
}

function renderBattleOverview() {
  const human = engine.players.find(item => item.human);
  $("#battleAssistantOverview").innerHTML = getBattleOverview(engine, human.id).map(row => `
    <button type="button" class="battle-overview-row ${row.acting ? "acting" : ""} ${row.alive ? "" : "eliminated"}" data-overview-player="${row.id}">
      <span class="battle-overview-identity"><strong>${row.seat + 1} · ${row.name}${row.own ? "（你）" : ""}</strong><small>${row.role} · ${row.acting ? "行动中" : row.alive ? "存活" : "已退场"}</small></span>
      <span class="battle-overview-vitals"><span>体力 ${row.hp}/${row.maxHp}</span><span>能量 ${row.energy}/${row.maxEnergy}</span><span>手牌 ${row.handCount}</span></span>
      <span class="battle-overview-effects">
        ${row.equipment.length ? `<span class="battle-overview-equipment">${row.equipment.join(" · ")}</span>` : ""}
        ${row.statuses.map(status => `<span class="battle-overview-status">${status}</span>`).join("")}
      </span>
      <span class="battle-overview-link">详情</span>
    </button>`).join("");
}

function openBattleAssistant(opener) {
  if (!engine || engine.winner || battleAssistantDialog.open) return;
  clearTimeout(aiTimer);
  clearAdviceLocation();
  assistantOpener = opener;
  const adviceView = opener.hasAttribute("data-battle-advice");
  if (adviceView && openBattlePanel) setBattlePanel(null);
  $("#battleAssistantTitle").textContent = adviceView ? "AI 推荐" : "全场状态";
  $("#battleAssistantAdvice").hidden = !adviceView;
  $("#battleAssistantOverview").hidden = adviceView;
  if (adviceView) {
    viewedAdvice = readBattleAdvice();
    $("#battleAdviceAction").textContent = viewedAdvice?.label || "暂无明确推荐";
    $("#battleAdviceReason").textContent = viewedAdvice?.reason || (engine.canAct(engine.players.find(item => item.human).id) ? "可以查看技能和全场状态，再决定下一步。" : "轮到你出牌或处理常见响应时可查看建议。");
    $("#locateBattleAdvice").hidden = !viewedAdvice;
  } else {
    renderBattleOverview();
  }
  battleAssistantDialog.showModal();
  $("#closeBattleAssistant").focus({ preventScroll: true });
}

function highlightBattleAdvice(advice, moveFocus = true) {
  const selector = {
    active: "#activeSkillButton",
    signature: "#signatureButton",
    stance: "#landlordStanceButton",
    end: $("#compactEndTurnButton").getClientRects().length ? "#compactEndTurnButton" : "#endTurnButton",
    response: advice.useCard ? "#acceptResponse" : "#declineResponse"
  }[advice.kind];
  const control = advice.kind === "card" ? $(`[data-card="${CSS.escape(advice.cardUid)}"]`)
    : advice.kind === "choice" ? $(`#choiceOptions [data-choice-value="${CSS.escape(advice.choiceValue)}"]`)
      : $(selector);
  if (!control || control.disabled) return;
  locatedAdvice = advice;
  control.classList.add("battle-advice-location");
  if (advice.targetId && !["response", "choice"].includes(advice.kind)) {
    $(`#game [data-player="${CSS.escape(advice.targetId)}"]`)?.classList.add("battle-advice-location");
  }
  if (moveFocus) {
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
    control.focus({ preventScroll: true });
  }
}

document.querySelectorAll("[data-battle-advice], [data-battle-overview]").forEach(button => {
  button.hidden = button.matches("#choiceDialog [data-battle-advice]");
  button.addEventListener("click", () => openBattleAssistant(button));
});
$("#battleAssistantOverview").addEventListener("click", event => {
  const row = event.target.closest("[data-overview-player]");
  if (!row) return;
  row.focus({ preventScroll: true });
  openPlayerDetail(row.dataset.overviewPlayer);
});
$("#locateBattleAdvice").addEventListener("click", () => {
  const current = readBattleAdvice();
  if (!sameBattleAdvice(current, viewedAdvice)) {
    viewedAdvice = null;
    $("#battleAdviceAction").textContent = "这条建议已过期";
    $("#battleAdviceReason").textContent = "请关闭后重新查看当前局面的推荐。";
    $("#locateBattleAdvice").hidden = true;
    return;
  }
  adviceToLocate = current;
  battleAssistantDialog.close();
});
battleAssistantDialog.addEventListener("close", () => {
  if (battleAssistantDialog.open) return;
  const locate = adviceToLocate;
  adviceToLocate = null;
  viewedAdvice = null;
  assistantOpener?.focus({ preventScroll: true });
  assistantOpener = null;
  if (!engine || engine.winner) return;
  if (locate && sameBattleAdvice(locate, readBattleAdvice())) highlightBattleAdvice(locate);
  if (!responseDialog.open && !choiceDialog.open && !discardDialog.open) continueFlow(320);
});

function showResult() {
  if (!engine?.winner || resultDialog.open) return;
  if (playerDetailDialog.open) { inspectedPlayerId = null; playerDetailDialog.close(); }
  if (cardDetailDialog.open) { inspectedCardUid = null; cardDetailDialog.close(); }
  const won = engine.humanWon();
  $("#resultIcon").textContent = won ? "胜" : "败";
  $("#resultTitle").textContent = won ? "你赢得了这场战斗" : "这一次，命运站在对面";
  $("#resultCopy").textContent = `${engine.winner.label} · 对局进行至第 ${engine.round} 轮。`;
  renderFinalReport(engine);
  resultDialog.showModal();
  resultDialog.scrollTop = 0;
}

$("#resultLobby").addEventListener("click", returnLobby);
$("#rematchButton").addEventListener("click", () => {
  selectedMode = lastMode.modeId;
  selectedCharacter = lastMode.humanCharacterId;
  if (selectedMode === "landlord1v2") returnLobby();
  else resultDialog.close();
  startGame();
});
$("#soundButton").addEventListener("click", event => { event.currentTarget.classList.toggle("muted"); showToast(event.currentTarget.classList.contains("muted") ? "音效已关闭" : "音效已开启（演示）"); });
const battlePanels = [
  { id: "timelinePanel", toggle: "logToggle", close: "logClose" },
  { id: "intelPanel", toggle: "intelToggle", close: "intelClose" }
];

function setBattlePanel(id, moveFocus = false) {
  const previous = openBattlePanel;
  openBattlePanel = id;
  if (id) clearTimeout(aiTimer);
  for (const panel of battlePanels) {
    const open = panel.id === id;
    const drawer = document.getElementById(panel.id);
    drawer.classList.toggle("open", open);
    drawer.inert = !open;
    document.getElementById(panel.toggle).setAttribute("aria-expanded", String(open));
  }
  $("#intelScrim").classList.toggle("open", Boolean(id));
  $(".battlefield").inert = Boolean(id);
  $("#battleToolbar").inert = Boolean(id);
  $("#compactEndTurnButton").inert = Boolean(id);
  if (moveFocus) {
    const panel = battlePanels.find(item => item.id === (id || previous));
    document.getElementById(id ? panel.close : panel.toggle).focus({ preventScroll: true });
  }
}

function closeBattlePanel() {
  if (!openBattlePanel) return false;
  setBattlePanel(null, true);
  continueFlow(320);
  return true;
}

$("#battleToolbar").append($(".control-stack"));
game.classList.add("battle-hud-ready");
setBattlePanel(null);
for (const { id, toggle, close } of battlePanels) {
  document.getElementById(toggle).addEventListener("click", () => {
    if (openBattlePanel === id) closeBattlePanel();
    else setBattlePanel(id, true);
  });
  document.getElementById(close).addEventListener("click", closeBattlePanel);
}
$("#intelScrim").addEventListener("click", closeBattlePanel);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (closeBattleReadLayer()) {
    event.preventDefault();
    return;
  }
  const dialog = document.activeElement?.closest("dialog[open]") || $("dialog[open]");
  if (!dialog && !openBattlePanel && engine && (selectedCard || selectingActive || selectingSignature)) {
    event.preventDefault();
    return cancelTargeting();
  }
  if ([responseDialog, discardDialog, choiceDialog, resultDialog].includes(dialog) || (!dialog && closeBattlePanel())) {
    event.preventDefault();
  }
});

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
}

bindProfile();
$("#profileButton").hidden = false;
$(".table-tools").hidden = false;
$("#resultDialog").classList.add("records-modal");
renderCardCodex();
renderLobby();
$("#landlordRules").hidden = false;
$("#landlordBuffRules").hidden = false;
$("#bleachRules").hidden = false;
