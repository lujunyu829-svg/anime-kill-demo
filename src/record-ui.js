import { raidBosses, raidDifficulties } from "./raid.js";
import { characters, getCharacter, getMode, modes, portraitPath, roles } from "./data.js";
import { addMatch, matchSnapshot, PROFILE_KEY, readProfile } from "./match-record.js";

function recordText(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function recordHero(id) {
  return getCharacter(id) || raidBosses.find(b => b.id === id);
}

function recordModeName(match) {
  if (!match.raid) return getMode(match.mode)?.name;
  const level = raidDifficulties.find(d => d.id === match.raid.difficulty);
  return (recordHero(match.raid.bossId)?.name || "次元讨伐") + " · " + (level?.name || "普通");
}

function recordPortrait(id) {
  const hero = recordHero(id);
  return hero ? `<img src="${portraitPath(hero.id)}" alt="">` : "";
}

function recordMetrics(items) {
  return items.map(([label, value]) => `<div><small>${label}</small><strong>${recordText(value)}</strong></div>`).join("");
}

function recordTime(value) {
  return new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function reportMarkup(match) {
  const mvp = match.players.filter(p => p.titles.includes("全场最佳"));
  const names = mvp.map(p => recordHero(p.characterId)?.name).join("、");
  return `<div class="report-strip">
    <div>${recordModeName(match)} · ${recordText(match.finish)}${match.rift ? " · 裂隙收束" : ""}</div>
    <small>${recordTime(match.startedAt)} — ${recordTime(match.endedAt)} · v${recordText(match.version)}</small>
    ${names ? `<b>MVP　${names}</b>` : ""}
  </div>
  <div class="report-grid report-heading"><span>角色 · 点击展开</span><span>伤害</span><span>承伤</span><span>治疗</span><span>击败</span><span>技能</span><span>评级</span></div>
  ${match.players.map(p => {
    const hero = recordHero(p.characterId);
    const metrics = [["主动技", p.active], ["招牌技", p.signature], ["恢复自身", p.selfHeal], ["救援他人", p.rescues],
      ["获得护盾", p.shields], ["护盾吸收", p.absorbed], ["授盾他人", p.granted], ["保护减伤", p.protected],
      ["摸牌", p.drawn], ["弃牌", p.discarded], ["取消他人", p.cancelled], ["贡献分", p.score]];
    if (p.dream != null) metrics.push(["梦想航迹", Number(p.dream) + "/3"], ["觉醒", p.awakeRound ? "第" + Number(p.awakeRound) + "轮" : "未觉醒"]);
    return `<details class="report-row ${p.human ? "mine" : ""}">
      <summary class="report-grid">
        <span class="report-person">${recordPortrait(p.characterId)}<span>${hero?.name || "未知角色"}${p.human ? " · 你" : ""}
          <small>${roles[p.roleId]?.name || ""}${p.titles.length ? " · " + recordText(p.titles.join(" / ")) : ""}</small></span></span>
        ${[p.damage,p.taken,p.healing,p.kills,Number(p.active)+Number(p.signature)].map(n => `<span>${Number(n)}</span>`).join("")}
        <b>${recordText(p.grade)} <i>⌄</i></b>
      </summary>
      <div class="report-metrics">${recordMetrics(metrics)}</div>
    </details>`;
  }).join("")}
  <details class="report-help"><summary>评分和统计说明</summary>
  每点伤害 2 分，治疗他人、救援成功和击败敌方各 3 分。取消他人卡牌、保护减伤和授盾他人每次或每点 2 分。护盾吸收每点 1 分，承伤最多计 4 分。
  全场最高分为 MVP，可并列。次元讨伐只评选讨伐队员。达到最高分的 90%、65%、40% 分别为 S、A、B，其余为 C。
  治疗栏只计他人，技能栏为主动技与招牌技之和。摸牌不含起手发牌，弃牌按弃牌流程统计。逆转乾坤代表仅剩 1 体力时击败敌方。</details>`;
}

const reportedGames = new WeakSet();
export function renderFinalReport(game) {
  if (reportedGames.has(game)) return;
  const match = matchSnapshot(game);
  if (!match) return;
  reportedGames.add(game);
  const content = document.querySelector("#resultReport");
  content.innerHTML = reportMarkup(match);
  try {
    const profile = readProfile(localStorage);
    addMatch(profile, match);
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    content.insertAdjacentHTML("afterbegin", "<p>本地档案不可读或空间不足，本局战绩未保存。</p>");
  }
}

function winRate(row) {
  return row?.games ? (row.wins * 100 / row.games).toFixed(1) + "%" : "—";
}

function profileOverview(data) {
  const played = characters.filter(c => data.characters[c.id]?.games)
    .sort((a,b) => data.characters[b.id].games - data.characters[a.id].games);
  const packs = new Map();
  for (const hero of played) {
    const name = hero.pack || "基础角色";
    packs.set(name, (packs.get(name) || 0) + data.characters[hero.id].games);
  }
  return `<div class="report-metrics record-totals">${recordMetrics([
    ["累计对局", data.games], ["总胜率", winRate(data)], ["最高连胜", data.bestStreak], ["单局最高伤害", data.bestDamage]
  ])}</div>
  <div class="mode-split">${modes.map(mode => {
    const row = data.modes[mode.id];
    return `<div>${mode.name}<b>${winRate(row)}</b><small>${Number(row?.wins || 0)} 胜 / ${Number(row?.games || 0)} 局</small></div>`;
  }).join("")}</div>
  ${played.length ? `<h3>扩展包出场</h3><div class="record-packs">${[...packs].map(([name,n]) => `<span>${name} <b>${Number(n)}</b></span>`).join("")}</div>
  <h3>常用角色</h3>${played.map(hero => {
    const row = data.characters[hero.id];
    return `<div class="record-line">${recordPortrait(hero.id)}<strong>${hero.name}</strong><span>${Number(row.games)} 局</span><span>胜率 ${winRate(row)}</span><span>最高伤害 ${Number(row.bestDamage)}</span></div>`;
  }).join("")}` : '<p class="record-empty">完成一场对局后，就能看到常用角色和扩展包战绩。</p>'}`;
}

export function bindProfile() {
  const dialog = document.querySelector("#profileDialog"), content = dialog.querySelector("#profileContent");
  const filter = dialog.querySelector("select"), tabs = dialog.querySelectorAll("[data-profile-tab]");
  let tab, data;
  filter.innerHTML = '<option value="">全部模式</option>' + modes.map(m => `<option value="${m.id}">${m.name}</option>`).join("");
  function draw() {
    for (const button of tabs) button.setAttribute("aria-pressed", button.dataset.profileTab === tab);
    filter.hidden = tab !== "history";
    if (!data) {
      content.textContent = "无法读取本地档案，请检查浏览器存储权限或重置损坏的档案。";
      return;
    }
    if (tab === "overview") content.innerHTML = profileOverview(data);
    else {
      content.innerHTML = data.history.map((match, index) => {
        if (filter.value && match.mode !== filter.value) return "";
        const self = match.players.find(p => p.human);
        return `<details class="record-entry"><summary class="record-line">
          ${recordPortrait(self.characterId)}<strong>${getCharacter(self.characterId)?.name}</strong>
          <span>${recordModeName(match)} · ${Number(match.rounds)} 轮</span>
          <small>${recordTime(match.endedAt)}</small><b class="${match.won ? "won" : "lost"}">${match.won ? "胜利" : "战败"} ⌄</b>
        </summary><div class="record-detail"><strong>${recordText(match.winner)}</strong>${reportMarkup(match)}
        <button class="ghost-button small" data-delete="${index}">删除本条记录</button></div></details>`;
      }).join("") || '<p class="record-empty">暂无对局记录</p>';
    }
  }
  function load() {
    try { data = readProfile(localStorage); } catch { data = null; }
    draw();
  }
  document.querySelector("#profileButton").onclick = () => {
    tab = "overview";
    filter.value = "";
    load();
    dialog.showModal();
    dialog.scrollTop = 0;
  };
  for (const button of tabs) button.onclick = () => { tab = button.dataset.profileTab; draw(); };
  filter.onchange = draw;
  dialog.addEventListener("click", event => {
    const button = event.target.closest("[data-delete], #resetProfile");
    if (!button) return;
    const clear = button.id === "resetProfile";
    if (!confirm(clear ? "确定清空全部战绩与个人档案？进行中的存档会保留。" : "删除这条记录？累计战绩会保留。")) return;
    try {
      if (clear) localStorage.removeItem(PROFILE_KEY);
      else {
        const selected = data.history[Number(button.dataset.delete)];
        const latest = readProfile(localStorage);
        const row = latest.history.findIndex(m => m.endedAt === selected.endedAt && m.startedAt === selected.startedAt);
        if (row >= 0) latest.history.splice(row, 1);
        localStorage.setItem(PROFILE_KEY, JSON.stringify(latest));
      }
      load();
    } catch { content.textContent = "本地存储不可用，删除失败。"; }
  });
}
