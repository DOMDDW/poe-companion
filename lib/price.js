// 装备文本 → 结构化 + 估价（PoE1 / PoE2）
//
// PoE1 走完整的词缀权重引擎（lib/item-parser.js + lib/affix-data.js + lib/pricing.js）；
// PoE2 的物品体系不同（无连结石、词缀池不一样，且没有可靠离线基底表），
// 所以这里只做「识别 + 行情取价」，识别不了的稀有装交给用户手填，绝不硬编一个假价格。

import { parseItemText } from "./item-parser.js";
import { estimate } from "./pricing.js";

/** 两代通用的轻量解析：只取定价真正需要的字段 */
export function quickParse(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim());
  const out = { rarity: "normal", name: "", baseType: "", itemClass: "", ilvl: null, mods: [], corrupted: false, sockets: "" };
  const clean = lines.filter(Boolean);

  for (const l of clean) {
    let m;
    if ((m = l.match(/^Item Class:\s*(.+)$/i))) out.itemClass = m[1].trim();
    else if ((m = l.match(/^Rarity:\s*(.+)$/i))) {
      const r = m[1].toLowerCase();
      out.rarity = /unique/i.test(r) ? "unique" : /rare/i.test(r) ? "rare" : /magic/i.test(r) ? "magic" : "normal";
    } else if ((m = l.match(/^Item Level:\s*(\d+)/i))) out.ilvl = Number(m[1]);
    else if (/^Corrupted$/i.test(l)) out.corrupted = true;
    else if ((m = l.match(/^Sockets:\s*(.+)$/i))) out.sockets = m[1].trim();
  }

  // 名称块：Rarity 之后、第一条属性/分隔线之前，最多两行（名字 + 基底）
  const ridx = clean.findIndex((l) => /^Rarity:/i.test(l));
  if (ridx >= 0) {
    const nameLines = [];
    for (let i = ridx + 1; i < clean.length && nameLines.length < 2; i++) {
      const l = clean[i];
      if (/^-{3,}$/.test(l)) break;
      if (/^(Item Class|Quality|Requirements|Item Level|Sockets|Level|Str|Dex|Int|Armour|Evasion|Energy Shield|Physical Damage|Elemental Damage|Critical Strike|Attack Speed|Chance to Block|Stack Size)/i.test(l)) break;
      nameLines.push(l);
    }
    out.name = nameLines[0] || "";
    out.baseType = nameLines[1] || (out.rarity === "normal" ? nameLines[0] : "");
  }

  // 词条：分隔线之后的非属性行
  const sep = clean.findIndex((l) => /^-{3,}$/.test(l));
  const tail = sep >= 0 ? clean.slice(sep + 1) : clean;
  out.mods = tail.filter((l) => !/^-{3,}$/.test(l)
    && !/^(Quality|Item Level|Sockets|Level|Str|Dex|Int|Armour|Evasion|Energy Shield|Requirements|Corrupted|Mirrored|Unidentified)/i.test(l));

  return out;
}

/**
 * 单件估价。
 * @returns {{ chaos:number|null, source:string, note:string }}
 */
export function priceItem(text, ctx) {
  const { game = "poe1", basesJson = null, market = null } = ctx || {};
  const quick = quickParse(text);

  if (game === "poe1" && basesJson) {
    const item = parseItemText(text, basesJson);
    if (!item.error) {
      const isUnique = item.rarity === "unique_or_imitated" || item.rarity === "unique" || (item.base && item.base.unique);
      const live = isUnique && market ? market.findUnique(item.name) : null;
      if (live) return { chaos: live.chaos, source: "行情 · 挂单中位价", note: `样本 ${live.sample ?? "—"} 条`, item, quick, unique: true };
      const est = estimate(item, { market, divineRate: market?.currency?.divineInChaos || 150 });
      return {
        chaos: Number.isFinite(est.mid) ? est.mid : null,
        source: isUnique ? "离线估算（未接行情）" : "词缀权重估算",
        note: isUnique ? "未拿到同款暗金行情" : "量级参考，不是成交价",
        item, quick, unique: isUnique
      };
    }
  }

  // PoE2 或解析失败：只认暗金行情，其余交人手填
  if (quick.rarity === "unique" && market) {
    const live = market.findUnique(quick.name);
    if (live) return { chaos: live.chaos, source: "行情 · 挂单中位价", note: `样本 ${live.sample ?? "—"} 条`, quick, unique: true };
  }
  return {
    chaos: null,
    source: quick.rarity === "unique" ? "未取到行情" : "需手动定价",
    note: game === "poe2" ? "流放 2 离线无可靠价表，请填实际成交价或接入行情代理" : "这件没有可用的离线价表",
    quick, unique: quick.rarity === "unique"
  };
}

export const RARITY_LABEL = { normal: "普通", magic: "魔法", rare: "稀有", unique: "暗金" };
