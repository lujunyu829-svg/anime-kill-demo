export const bleachPackId = "bleach_spirit_duel";
const bleachPackName = "灵压交锋";

export const bleachCharacters = [
  { id: "ichigo", name: "黑崎一护", role: "输出", hp: 4, handLimit: 4, glyph: "斩", color: "#e78b39",
    skills: [{ name: "战意", text: "每轮首次普通突击被完整防御时，获得1点能量。" }],
    signature: { name: "卍解·天锁斩月", target: "self", text: "每局一次。持续至自己下个回合结束；期间每个自己的回合可多使用1次普通突击，普通突击无视距离，月牙天冲替换为黑色月牙。" } },
  { id: "rukia", name: "朽木露琪亚", role: "控制", hp: 3, handLimit: 5, glyph: "雪", color: "#9fb9e9",
    skills: [{ name: "袖白雪", text: "对月白目标的下一次普通突击需额外1张防御。攻击不会解除月白。" }],
    signature: { name: "卍解·白霞罚", target: "enemy", text: "引爆月白，先摸1张牌，再发动2伤害、需2防的技能攻击。结算后进入解冻，至本回合结束前不能主动使用突击或伤害策略牌。" } },
  { id: "byakuya", name: "朽木白哉", role: "防御／输出", hp: 4, handLimit: 4, glyph: "桜", color: "#cd8aba",
    skills: [{ name: "花瓣护阵", text: "布阵队友下次被普通突击时，可弃1张基础牌为该队友补1防。该次攻击后或自己下回合开始时移除阵。" }],
    signature: { name: "卍解·千本桜景严", target: "self", text: "持续至自己下个回合结束。主动技改为歼景：消耗1能量，对距离2内敌人发动2伤害、需2防的技能攻击。" } },
  { id: "hitsugaya", name: "日番谷冬狮郎", role: "控制／保护", hp: 4, handLimit: 4, glyph: "冰", color: "#6fd9e8",
    skills: [{ name: "冰缚", text: "被冰缚者下次使用普通突击时，另弃1张手牌或令该次突击伤害-1，随后移除冰缚。" }],
    signature: { name: "卍解·大红莲冰轮丸", target: "self", text: "获得3枚冰花，至自己下回合开始或耗尽。角色将受到普通突击伤害时，可花1枚减免其中1点，每次伤害最多消耗1枚。" } },
  { id: "kenpachi", name: "更木剑八", role: "爆发", hp: 5, handLimit: 4, glyph: "剑", color: "#df805b",
    skills: [{ name: "遇强则强", text: "自己回合开始时，每损失1点体力额外摸1张牌。每轮首次受到敌方实际伤害后，下一张普通突击攻击距离+1，最晚在自己下个回合结束时失效。" }],
    signature: { name: "卍解", target: "self", text: "体力不高于2时每局可用一次。清除眼罩待用加伤并锁定眼罩。到本回合结束，普通突击伤害+1，需额外1防；每次命中后自己失去1点体力。" } },
  { id: "urahara", name: "浦原喜助", role: "辅助／资源", hp: 4, handLimit: 5, glyph: "改", color: "#9abe76",
    skills: [{ name: "技术支援", text: "每轮首次有另一名友方填入空装备槽时，获得1点能量。" }],
    signature: { name: "卍解·观音开红姬改", target: "ally", text: "立即重构一名距离2内友方。至自己下个回合结束，主动技变为重构：选回复1体力，或清除1层毒素、1点摸牌冻结或能量封锁。" } },
  { id: "aizen", name: "蓝染惣右介", role: "控制", hp: 4, handLimit: 4, glyph: "镜", color: "#a791db",
    skills: [{ name: "完全催眠", text: "标记角色首次以普通突击攻击你时，可弃1张手牌取消突击，随后移除标记。" }],
    signature: { name: "崩玉解放", target: "self", text: "每局一次，获得2点护盾。至自己下回合开始，发动完全催眠时免弃牌。" } },
  { id: "orihime", name: "井上织姬", role: "保护", hp: 3, handLimit: 5, glyph: "花", color: "#efa87a",
    skills: [{ name: "盾舜六花", text: "每轮首次有另一名友方用本轮获得的织姬护盾抵挡伤害时，织姬获得1点能量。" }],
    signature: { name: "双天归盾", target: "ally", text: "保护距离2内一名友方，包括自己。至织姬下回合开始前，抵消一次即将扣除的体力，最多2点伤害。" } },
  { id: "uryu", name: "石田雨龙", role: "远程／输出", hp: 4, handLimit: 4, glyph: "弓", color: "#92b5ff",
    skills: [{ name: "灵子集束", text: "每轮首次以普通突击命中或足量防住突击时，获得1枚灵子箭，上限2枚。" }],
    signature: { name: "灵子连射", target: "enemy", text: "至少有1枚灵子箭时，消耗全部灵子箭，对距离3内一名敌人发动2伤害的技能攻击，所需防御为箭数+1。" } },
  { id: "ulquiorra", name: "乌尔奇奥拉", role: "爆发", hp: 4, handLimit: 4, glyph: "虚", color: "#75d1ad",
    skills: [{ name: "虚之再生", text: "每轮首次受到至少2点实际伤害且仍存活时，获得1点能量。" }],
    signature: { name: "归刃·黑翼大魔", target: "self", text: "体力不高于2时，每局一次。获得1点护盾，至下个自己回合结束，虚闪变为距离3、需2防的黑虚闪。" } }
].map(character => ({
  ...character, series: "死神", packId: bleachPackId, pack: bleachPackName,
  signature: { ...character.signature, cost: 4, effect: `bleachSignature:${character.id}` }
}));

export const bleachActives = {
  ichigo: { name: "月牙天冲", target: "enemy", cost: 1, effect: "bleachGetsuga", text: "对距离2内敌人发动1伤害、需1防的技能攻击。" },
  rukia: { name: "月白", target: "enemy", cost: 0, effect: "bleachMoon", text: "冻结距离2内一名敌人，至自己下回合开始。" },
  byakuya: { name: "千本桜", target: "ally", cost: 1, effect: "bleachPetal", text: "为距离2内一名其他队友布阵，可在该队友下次被突击时补防。" },
  hitsugaya: { name: "冰轮丸", target: "enemy", cost: 0, effect: "bleachFrost", text: "给距离2内一名敌人施加冰缚，至自己下回合开始。若没有冰花，摸1张牌。" },
  kenpachi: { name: "摘下眼罩", target: "self", cost: 0, costText: "失去1体力", effect: "bleachEyepatch", text: "失去1点体力，下一张普通突击在本回合内伤害+1。" },
  urahara: { name: "红姬改造", target: "ally", cost: 1, costText: "1能量＋弃1牌", effect: "bleachRework", text: "从弃牌堆选装备，为距离2内一名友方补一个空槽，可选自己。" },
  aizen: { name: "镜花水月", target: "enemy", cost: 0, effect: "bleachMirror", text: "摸1张牌，标记距离2内敌人，至自己下回合开始。其下次突击你时可发动完全催眠。" },
  orihime: { name: "三天结盾", target: "ally", cost: 1, effect: "bleachShield", text: "为距离2内一名友方获得1点护盾。" },
  uryu: { name: "灵弓", target: "enemy", cost: 0, costText: "1枚灵子箭", effect: "bleachBow", text: "消耗1枚灵子箭，对距离3内敌人发动1伤害、需1防的技能攻击。" },
  ulquiorra: { name: "虚闪", target: "enemy", cost: 2, effect: "bleachCero", text: "对距离2内敌人发动1伤害、需1防的技能攻击。" }
};

for (const skill of Object.values(bleachActives)) skill.costText ||= `${skill.cost}能量`;
