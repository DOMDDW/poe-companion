// 估价引擎：基底基准价 + 词缀加成 + 连线加成 → 神圣石区间。
//
// 明确的能力边界（README 同步说明）：
//   本模块给出的是「量级参考」，不是成交价。真实交易价由市场供需、赛季阶段、
//   议价决定，PoE1 高价值装备的实际成交价可偏离中位数数倍。
//   离线示例库的数值为占位数据；接入真实行情源后，base_chaos 与词缀单价
//   会被实时数据覆盖，公式本身不变。

import { LINK_VALUE, FRAGMENT_KEYWORDS } from "./affix-data.js";

const CHAOS_PER_DIVINE = 200; // 离线示例换算比；接真实源后由通货接口覆盖

/** 混沌 → 神圣，带可读文案 */
export function toDivine(chaos, rate = CHAOS_PER_DIVINE) {
  const d = chaos / rate;
  if (d >= 100) return { divine: d, text: Math.round(d) + " 神圣", precise: d >= 1000 };
  if (d >= 10) return { divine: d, text: d.toFixed(1) + " 神圣" };
  if (d >= 1) return { divine: d, text: d.toFixed(2) + " 神圣" };
  return { divine: d, text: chaos >= 1 ? Math.round(chaos) + " 混沌" : "低于 1 混沌" };
}

/**
 * 计算估价。
 * @param {object} item parseItemText 的输出
 * @param {object} opts { divineRate, market }
 *   market.currency.divineInChaos  实时神圣石换算比（优先于 divineRate）
 *   market.unique                  同款暗金行情 { chaos, low, high, sample, variants, updated }
 * @returns {{low:number, mid:number, high:number, chaos:{}, divine:{}, breakdown:[], flags:[], source:string}}
 */
export function estimate(item, opts = {}) {
  const flags = [];
  const breakdown = [];
  const mk = opts.market || null;
  const rate = (mk && mk.currency && mk.currency.divineInChaos) || opts.divineRate || CHAOS_PER_DIVINE;

  let base = item.base ? item.base.base_chaos : 1;
  let marketUnique = null;
  breakdown.push({ label: "基底" + (item.base ? "：" + (item.base.zh || item.base.en) : "（未识别，按通用 1 混沌）"), chaos: base });

  // 词缀加成：命中词缀单价 × 数值归一（示例口径：按数值线性，档位高者已含在单价里）
  let affixChaos = 0;
  const unmatched = [];
  for (const a of [...item.explicit, ...item.implicit]) {
    if (a.match) {
      const scale = a.match.tier <= 1 ? 1.6 : a.match.tier === 2 ? 1.0 : a.match.tier === 3 ? 0.55 : 0.3;
      // 数值归一：有区间就按区间算百分位，没区间退回经验口径；否定词（降低/减少）封顶 0.6
      let valueScale = 1;
      if (a.value && a.value > 0) {
        if (Array.isArray(a.match.range) && a.match.range.length === 2) {
          const [lo, hi] = a.match.range;
          const ratio = Math.max(0, Math.min(1, (a.value - lo) / Math.max(1, hi - lo)));
          valueScale = 0.55 + ratio * 1.35;
        } else {
          valueScale = Math.min(2.2, 0.6 + a.value / 90);
        }
      }
      if (a.negated) valueScale = Math.min(valueScale, 0.6);
      const gain = a.match.chaos * scale * valueScale;
      affixChaos += gain;
      breakdown.push({ label: "词缀 " + a.text.slice(0, 24), chaos: gain });
    } else {
      unmatched.push(a.text.slice(0, 20));
    }
  }
  if (unmatched.length) flags.push("有 " + unmatched.length + " 条词缀未命中词缀表，估价可能偏低：" + unmatched.join("、"));

  // 附魔：单一强力附魔显著抬价
  let enchantChaos = 0;
  for (const e of item.enchant || []) {
    if (/Cast Speed|施放速度/i.test(e.text)) enchantChaos += 90;
    else if (/Reservation| reservation|保留/i.test(e.text)) enchantChaos += 60;
    else enchantChaos += 15;
  }
  if (enchantChaos) breakdown.push({ label: "附魔", chaos: enchantChaos });

  // 连线
  const linkChaos = LINK_VALUE[Math.min(6, item.links || 0)] || 0;
  if (linkChaos) breakdown.push({ label: "连线 " + (item.sockets || []).length + " 孔 " + item.links + " 连", chaos: linkChaos * Math.max(base, 5) * 0.25 });

  // 暗金：有实时行情就用行情，没有就走基底价，词缀一律不参与
  const isUnique = (item.base && item.base.unique) || item.rarity === "unique_or_imitated" || item.rarity === "unique";
  if (isUnique) {
    breakdown.length = 0;
    marketUnique = mk && mk.unique ? mk.unique : null;
    if (marketUnique && Number.isFinite(marketUnique.chaos)) {
      base = marketUnique.chaos;
      breakdown.push({ label: "暗金行情 " + marketUnique.key + "（" + (marketUnique.variants || 1) + " 个变体）", chaos: base });
      flags.push("行情为同名变体中位价，带孔数/词条差异的版本会偏离；挂单价" + (marketUnique.low != null ? " " + Math.round(marketUnique.low) + "～" + Math.round(marketUnique.high) + " 混沌" : "") + "。");
      if (marketUnique.sample && marketUnique.sample < 5) flags.push("样本量偏少（" + marketUnique.sample + " 条挂单），价格波动大");
    } else {
      breakdown.push({ label: "暗金 " + (item.base ? (item.base.zh || item.base.en) : item.name), chaos: base });
      flags.push("暗金价格由具体变体与赛季决定，此处为基底参考价");
    }
    affixChaos = 0;
  }

  let mid = (isUnique ? base : base + affixChaos + enchantChaos + linkChaos * Math.max(base, 5) * 0.25);

  // 腐化：可赎罪则增值，否则打折
  if (item.corrupted) { mid *= 0.6; flags.push("已腐化：无法再加工，通常压价约四成"); }
  // 物品等级门槛
  if (item.ilvl && item.base && item.base.ilvl_min && item.ilvl < item.base.ilvl_min) {
    mid *= 0.85; flags.push("物品等级 " + item.ilvl + " 低于该基底常见门槛 " + item.base.ilvl_min);
  }
  // 品质
  if (item.quality === 20) mid *= 1.04;

  // 地图碎片类：按通货计价，不做词缀估价
  const frag = FRAGMENT_KEYWORDS.find(([en]) => new RegExp(en, "i").test(item.name || ""));
  if (frag || item.category === "map") {
    return {
      low: mid * 0.8, mid, high: mid * 1.3,
      chaos: { low: mid * 0.8, mid, high: mid * 1.3 },
      divine: toDivine(mid, rate),
      divineLow: toDivine(mid * 0.8, rate).text,
      divineHigh: toDivine(mid * 1.3, rate).text,
      breakdown: [{ label: "地图/碎片类按通货参考价", chaos: mid }],
      flags: ["地图与碎片类应按通货直接计价，不走词缀公式", ...flags],
      divineRate: rate,
      marketUnique,
      source: mk && mk.live ? "live" : (item.source || "offline")
    };
  }

  // 有实时挂单区间时，用实际分布替代经验系数
  const useMarketRange = marketUnique && Number.isFinite(marketUnique.low) && Number.isFinite(marketUnique.high) && marketUnique.high > marketUnique.low;
  const low = useMarketRange ? marketUnique.low : mid * 0.72;
  const high = useMarketRange ? marketUnique.high : mid * 1.55;
  if (item.category === "unknown") flags.unshift("基底未识别，结果仅作量级参考");

  return {
    low, mid, high,
    chaos: { low, mid, high },
    divine: toDivine(mid, rate),
    divineLow: toDivine(low, rate).text,
    divineHigh: toDivine(high, rate).text,
    breakdown,
    flags,
    divineRate: rate,
    marketUnique,
    source: mk && mk.live ? "live" : (item.source || "offline")
  };
}

/** 生成官方交易站搜索链接（用户在浏览器打开即可看真实挂单，绕开 CORS） */
export function tradeUrl(item, league) {
  const query = {
    status: { option: "online" },
    stats: [{ type: "and", filters: [] }]
  };

  // 只有拿到真实 trade stat id 的词缀才能进搜索条件；
  // 本地词缀表的 id 是内部标识，直接塞进去会被交易站当成非法筛选。
  const statFilters = [...item.explicit, ...item.implicit]
    .filter((a) => a.match && a.match.tradeId)
    .slice(0, 4)
    .map((a) => ({
      id: a.match.tradeId,
      value: { min: a.value || null, max: null },
      disabled: false
    }));
  query.stats[0].filters = statFilters;

  const isUnique = item.rarity === "unique_or_imitated" || item.rarity === "unique" || (item.base && item.base.unique);
  if (isUnique) {
    // 暗金按名字搜最准；基底名作为 type 兜底
    if (item.base && item.base.en) query.type = item.base.en;
    const namePart = String(item.name || "").split(/[·・,]/)[0].trim();
    if (namePart) query.name = namePart;
  } else if (item.base && item.base.en) {
    query.type = item.base.en;
  }

  if (!statFilters.length && !query.type && !query.name) {
    return "https://www.pathofexile.com/trade";
  }

  const payload = { query, sort: { price: "asc" } };
  return "https://www.pathofexile.com/trade/search/" + encodeURIComponent(league || "Standard") +
    "?q=" + encodeURIComponent(JSON.stringify(payload));
}
