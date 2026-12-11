// 词缀参考表（离线示例口径）。
//
// 字段：
//   id       内部标识（不是交易站 stat id，交易站 id 需要另配 tradeId 才能进筛选）
//   zh/zhAlt/en  中英文写法，匹配时任一命中即可
//   tier     1 = T1/势力核心，2 = 常用有价值，3 = 常见，4 = 白菜
//   chaos    示例单价（混沌），接实时源后由行情覆盖量级
//   range    [最小, 最大] 观测区间，用于按数值算百分位；没有就按经验线性折算
//
// 这张表只影响「相对权重」，不声称等于真实成交价。宁可低估并提示，也不虚高。

export const AFFIXES = [
  // ---------- 生命 / 防御 ----------
  { id: "life_", en: "to maximum Life", zh: "到最大生命值", zhAlt: ["最大生命值", "最大生命"], prefix: true, chaos: 0.9, tier: 1, range: [10, 130], note: "生命前缀，按数值分档" },
  { id: "life_pct", en: "increased maximum Life", zh: "提高最大生命", zhAlt: ["生命上限"], prefix: true, chaos: 14, tier: 1, range: [3, 12] },
  { id: "life_regen_", en: "Life Regenerated per second", zh: "每秒再生生命", zhAlt: ["每秒生命再生", "生命再生"], suffix: true, chaos: 1.4, tier: 3, range: [2, 20] },
  { id: "es_", en: "to maximum Energy Shield", zh: "到最大能量护盾", zhAlt: ["最大能量护盾", "能量护盾"], prefix: true, chaos: 1.1, tier: 2, range: [10, 120] },
  { id: "es_pct", en: "increased Energy Shield", zh: "提高能量护盾", zhAlt: ["能量护盾提高"], prefix: true, chaos: 3.2, tier: 2, range: [10, 120] },
  { id: "armour_", en: "to Armour", zh: "到护甲值", zhAlt: ["护甲值"], prefix: true, chaos: 0.5, tier: 3, range: [10, 300] },
  { id: "armour_pct", en: "increased Armour", zh: "提高护甲", zhAlt: ["护甲提高"], prefix: true, chaos: 1.6, tier: 3, range: [10, 120] },
  { id: "evasion_", en: "to Evasion Rating", zh: "到闪避值", zhAlt: ["闪避值"], prefix: true, chaos: 0.5, tier: 3, range: [10, 400] },
  { id: "evasion_pct", en: "increased Evasion Rating", zh: "提高闪避值", zhAlt: ["闪避值提高"], prefix: true, chaos: 1.4, tier: 3, range: [10, 120] },
  { id: "defences_global", en: "increased Global Defences", zh: "全局防御", zhAlt: ["防御"], prefix: true, chaos: 1.5, tier: 3 },
  { id: "block_", en: "Chance to Block", zh: "格挡几率", zhAlt: ["格挡率"], suffix: true, chaos: 18, tier: 1, range: [2, 10] },
  { id: "spell_supp", en: "Suppression", zh: "法术压制", zhAlt: ["法术伤害压制"], suffix: true, chaos: 22, tier: 1, range: [4, 14] },
  { id: "stun_res_", en: "to Stun Threshold", zh: "眩晕阈值", zhAlt: ["晕厥阈值"], suffix: true, chaos: 1.0, tier: 3 },

  // ---------- 抗性 ----------
  { id: "res_all_", en: "to all Elemental Resistances", zh: "到全部元素抗性", zhAlt: ["所有元素抗性", "全部元素抗性"], prefix: true, chaos: 12, tier: 1, range: [4, 16] },
  { id: "res_fire_", en: "to Fire Resistance", zh: "到火焰抗性", zhAlt: ["火焰抗性"], prefix: true, chaos: 1.2, tier: 2, range: [6, 48] },
  { id: "res_cold_", en: "to Cold Resistance", zh: "到冰冷抗性", zhAlt: ["冰冷抗性"], prefix: true, chaos: 1.2, tier: 2, range: [6, 48] },
  { id: "res_light_", en: "to Lightning Resistance", zh: "到闪电抗性", zhAlt: ["闪电抗性"], prefix: true, chaos: 1.5, tier: 2, range: [6, 48] },
  { id: "chaos_res_", en: "to Chaos Resistance", zh: "到混沌抗性", zhAlt: ["混沌抗性"], prefix: true, chaos: 6, tier: 1, range: [5, 35] },
  { id: "res_max_", en: "to maximum Resistances", zh: "到最大抗性", zhAlt: ["最大抗性", "抗性上限"], prefix: true, chaos: 60, tier: 1, range: [1, 3] },

  // ---------- 攻击 / 施法 ----------
  { id: "attack_speed_", en: "increased Attack Speed", zh: "攻击速度", prefix: true, chaos: 3, tier: 1, range: [4, 17] },
  { id: "atk_speed_suffix", en: "to Attack Speed", zh: "攻击速度提高", suffix: true, chaos: 2.8, tier: 2, range: [4, 13] },
  { id: "cast_speed_", en: "increased Cast Speed", zh: "施放速度", prefix: true, chaos: 3.5, tier: 1, range: [4, 20] },
  { id: "cast_speed_greater", en: "significantly increased Cast Speed", zh: "显著提高施放速度", zhAlt: ["大幅提高施放速度"], prefix: true, chaos: 40, tier: 1, range: [25, 40], note: "T1 法系核心词缀" },
  { id: "spell_dmg", en: "Spell Damage", zh: "法术伤害", prefix: true, chaos: 2.2, tier: 1, range: [10, 90] },
  { id: "spell_dmg_greater", en: "Significantly increased Spell Damage", zh: "显著提高法术伤害", prefix: true, chaos: 30, tier: 1, range: [80, 110] },
  { id: "ele_dmg", en: "to Elemental Damage", zh: "到元素伤害", zhAlt: ["元素伤害"], prefix: true, chaos: 1.6, tier: 2, range: [10, 60] },
  { id: "phys_dmg_pct", en: "increased Physical Damage", zh: "提高物理伤害", zhAlt: ["物理伤害提高"], prefix: true, chaos: 2.4, tier: 2, range: [20, 180] },
  { id: "physical_dmg_", en: "adds Physical Damage", zh: "附加物理伤害", zhAlt: ["物理伤害"], prefix: true, chaos: 2.0, tier: 2 },
  { id: "light_dmg_", en: "adds Lightning Damage", zh: "附加闪电伤害", zhAlt: ["闪电伤害"], prefix: true, chaos: 1.9, tier: 2 },
  { id: "cold_dmg_", en: "adds Cold Damage", zh: "附加冰冷伤害", zhAlt: ["冰冷伤害"], prefix: true, chaos: 1.9, tier: 2 },
  { id: "fire_dmg_", en: "adds Fire Damage", zh: "附加火焰伤害", zhAlt: ["火焰伤害"], prefix: true, chaos: 1.8, tier: 2 },
  { id: "chaos_dmg_", en: "adds Chaos Damage", zh: "附加混沌伤害", zhAlt: ["混沌伤害"], prefix: true, chaos: 2.4, tier: 2 },
  { id: "proj_dmg", en: "Damage with Projectile Attacks", zh: "投射物攻击伤害", prefix: true, chaos: 2.5, tier: 2 },
  { id: "proj_speed_", en: "to Projectile Speed", zh: "投射物速度", prefix: true, chaos: 0.8, tier: 3 },
  { id: "minion_dmg", en: "to minimum and maximum Damage", zh: "到最小和最大伤害", zhAlt: ["最小和最大伤害"], prefix: true, chaos: 1.4, tier: 3 },
  { id: "minion_dmg_pct", en: "Minions deal increased Damage", zh: "召唤物伤害提高", zhAlt: ["召唤物伤害"], prefix: true, chaos: 9, tier: 1, range: [20, 110] },

  // ---------- 暴击 / 穿透 ----------
  { id: "crit_multi_", en: "to Critical Multiplier Bonus", zh: "暴击加成", zhAlt: ["暴击倍率", "暴击伤害加成", "Critical Strike Multiplier", "Critical Multiplier"], suffix: true, chaos: 1.8, tier: 2, range: [10, 40] },
  { id: "crit_chance_", en: "to Critical Strike Chance", zh: "暴击率", zhAlt: ["暴击几率"], suffix: true, chaos: 1.2, tier: 3, range: [10, 38] },
  { id: "global_crit", en: "Global Critical Strike", zh: "全局暴击", prefix: true, chaos: 4, tier: 2 },
  { id: "pen_fire", en: "Fire Penetration", zh: "火焰穿透", prefix: true, chaos: 26, tier: 1, range: [3, 12] },
  { id: "pen_cold", en: "Cold Penetration", zh: "冰霜穿透", zhAlt: ["冰冷穿透"], prefix: true, chaos: 26, tier: 1, range: [3, 12] },
  { id: "pen_light", en: "Lightning Penetration", zh: "闪电穿透", prefix: true, chaos: 24, tier: 1, range: [3, 12] },
  { id: "pen_ele", en: "Elemental Penetration", zh: "元素穿透", prefix: true, chaos: 34, tier: 1, range: [2, 10] },
  { id: "dot_multi", en: "Damage over Time Multiplier", zh: "持续伤害加成", zhAlt: ["持续伤害倍率"], suffix: true, chaos: 30, tier: 1, range: [5, 25] },

  // ---------- 速度 / 手感 ----------
  { id: "movement_speed_", en: "to Movement Speed", zh: "移动速度", zhAlt: ["移动速度"], suffix: true, chaos: 22, tier: 1, range: [10, 35] },
  { id: "cooldown_", en: "Cooldown Recovery", zh: "冷却回复", zhAlt: ["冷却缩减"], suffix: true, chaos: 16, tier: 1, range: [5, 25] },
  { id: "skill_duration", en: "Skill Effect Duration", zh: "技能效果持续时间", suffix: true, chaos: 1.3, tier: 3, range: [5, 30] },
  { id: "area_", en: "of Area of Effect", zh: "范围效果", zhAlt: ["范围效果"], suffix: true, chaos: 4, tier: 2, range: [5, 20] },
  { id: "duration_", en: "of Effect Duration", zh: "持续时间", zhAlt: ["持续时间"], suffix: true, chaos: 1.3, tier: 3 },

  // ---------- 资源 / 其它 ----------
  { id: "mana_", en: "to maximum Mana", zh: "最大魔力值", zhAlt: ["最大魔力"], suffix: true, chaos: 0.7, tier: 3, range: [10, 110] },
  { id: "mana_regen_", en: "of Mana Regeneration per second", zh: "每秒魔力回复", zhAlt: ["魔力回复"], suffix: true, chaos: 1.5, tier: 3, range: [10, 70] },
  { id: "life_recov_rate", en: "to Life and Mana Recovery Rate", zh: "生命与魔力回复速率", zhAlt: ["回复速率"], suffix: true, chaos: 18, tier: 1, range: [5, 25] },
  { id: "life_leech", en: "Life Leech", zh: "生命偷取", prefix: true, chaos: 5, tier: 2 },
  { id: "mana_leech", en: "Mana Leech", zh: "魔力偷取", prefix: true, chaos: 3, tier: 3 },
  { id: "accuracy_", en: "to Accuracy Rating", zh: "命中值", zhAlt: ["精准"], prefix: true, chaos: 0.3, tier: 4, range: [50, 500] },
  { id: "str_dex_", en: "to Strength and Dexterity", zh: "力量和敏捷", zhAlt: ["力量与敏捷"], suffix: true, chaos: 1.1, tier: 3, range: [5, 30] },
  { id: "int_all_", en: "to all Attributes", zh: "全部属性", zhAlt: ["所有属性", "全部属性"], suffix: true, chaos: 2.6, tier: 2, range: [5, 22] },
  { id: "attr_str", en: "to Strength", zh: "到力量", prefix: true, chaos: 0.4, tier: 4, range: [5, 55] },
  { id: "attr_dex", en: "to Dexterity", zh: "到敏捷", prefix: true, chaos: 0.4, tier: 4, range: [5, 55] },
  { id: "attr_int", en: "to Intelligence", zh: "到智慧", prefix: true, chaos: 0.4, tier: 4, range: [5, 55] },
  { id: "str_pct", en: "increased Strength", zh: "提高力量", prefix: true, chaos: 3, tier: 2, range: [3, 12] },
  { id: "dex_pct", en: "increased Dexterity", zh: "提高敏捷", prefix: true, chaos: 3, tier: 2, range: [3, 12] },
  { id: "int_pct", en: "increased Intelligence", zh: "提高智慧", prefix: true, chaos: 3, tier: 2, range: [3, 12] },
  { id: "gem_level", en: "to Level of all", zh: "技能宝石等级", zhAlt: ["所有技能等级", "宝石等级"], prefix: true, chaos: 120, tier: 1, range: [1, 2], note: "技能等级词缀极贵，离线口径给保守值" },
  { id: "aura_effect", en: "Aura Effect", zh: "光环效果", zhAlt: ["光环效果提高"], prefix: true, chaos: 24, tier: 1, range: [5, 25] },
  { id: "curse_effect", en: "Curse Effect", zh: "诅咒效果", prefix: true, chaos: 18, tier: 2, range: [5, 25] },
  { id: "warcry_", en: "Warcry", zh: "战吼", prefix: true, chaos: 12, tier: 2 }
];

// 连线价值（示例占位）：PoE1 中六连是价值分水岭
export const LINK_VALUE = {
  0: 0, 1: 0, 2: 0, 3: 0.4, 4: 3, 5: 25, 6: 130
};

export const FRAGMENT_KEYWORDS = [
  ["simulacrum|幻影", "幻影"],
  ["breach|裂痕", "裂痕"],
  ["harbinger|预言", "预言"],
  ["blight|丰饶", "丰饶"],
  ["delirium|谵妄", "谵妄"],
  ["ultimatum|决意", "决意"],
  ["expedition|探险", "探险"],
  ["anomaly|异象", "异象"],
  ["map|地图", "地图"]
];
