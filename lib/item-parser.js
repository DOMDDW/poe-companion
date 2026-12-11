// 物品文本解析：把游戏里 Ctrl+C 复制出来的装备文本（或 OCR 结果）解析成结构化对象。
//
// 真实 PoE1 复制文本长这样（3.x 客户端）：
//   """
//   Item Class: Body Armour
//   Rarity: Unique
//   Kaom's Heart
//   Glorious Plate
//   --------
//   Quality: +20% (augmented)
//   Armour: 1245 (augmented)
//   --------
//   Requirements:
//   Level: 67
//   --------
//   Sockets: R-R-R-R-R-R
//   --------
//   +500 to maximum Life
//   --------
//   Cannot be used with ...
//   """
// 段与段之间用 -------- 分隔；段 0 是物品头（名称+基底，可能夹属性行），
// 之后是属性段、需求段、插槽段，再往后才是词条段。
// 词条段的个数决定隐式：暗金常有「隐式 + 显式」两段，稀有通常只有一段显式。
// 旧版中文客户端用「物品类别 / 稀有度 / 物品等级」，所有判定都中英双写。

import { AFFIXES } from "./affix-data.js";

const ZH_TO_EN_BASE = new Map(); // 基底名（中/英）→ bases.json 条目

export function buildBaseIndex(basesJson) {
  ZH_TO_EN_BASE.clear();
  for (const b of basesJson.bases || []) {
    if (b.zh) ZH_TO_EN_BASE.set(norm(b.zh), b);
    if (b.en) ZH_TO_EN_BASE.set(norm(b.en), b);
  }
  return basesJson;
}

/** 归一化：全角转半角、压缩空白、小写（中文词条常带全角「＋／％」） */
export const norm = (s) => String(s ?? "")
  .normalize("NFKC")
  .toLowerCase()
  .replace(/\s+/g, " ")
  .trim();

const firstNumber = (line) => {
  const m = String(line).replace(/,/g, "").match(/(-?\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};

const RARITY_MAP = {
  normal: "normal", magic: "magic", rare: "rare", unique: "unique", "unique relic": "unique",
  普通: "normal", 魔法: "magic", 稀有: "rare", 传奇: "unique", 暗金: "unique"
};

const isDivider = (l) => /^-{3,}$|^_{3,}$|^={3,}$/.test(l.trim());

const STRUCT_RE = new RegExp([
  "^(sockets|连线|插槽)[:：]",
  "^(item level|物品等级)[:：]",
  "^(quality|品质)[:：]",
  "^(requires|要求|需要)",
  "^(armour|evasion|energy shield|ward|护甲值|闪避值|能量护盾|护甲|护盾)[:：]",
  "^(stack size|height|width|叠加|高度|宽度)[:：]",
  "^(corrupted|已腐化|已被腐化|unidentified|未鉴定|mirrored|已镜像|split|已分裂|scourged|influenced|势力影响)",
  "^(item class|物品类别|rarity|稀有度)[:：]",
  "^(note|备注)[:：]",
  "^\\d+%?$"
].join("|"), "i");

const AFFIX_HINT_RE = /^[-+%~＝=]|(?:\+\d|增加|提高|减少|降低|到|至|每|有|使|你的|your|increases?|decreases?|adds?|to |more |less |gain |cannot |allocates )/i;
const NEGATED_RE = /(减少|降低|reduced|decreased|less )/i;

/**
 * 解析装备文本。
 * @param {string} text 游戏复制文本或 OCR 文本
 * @param {object} basesJson data/bases.json 内容（需先 buildBaseIndex）
 */
export function parseItemText(text, basesJson) {
  const warnings = [];
  let lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { error: "内容为空，请先复制装备文本" };

  // OCR 常把整段包在三引号里
  if (/^"{3}$|^"$/.test(lines[0])) lines.shift();
  if (/^"{3}$|^"$/.test(lines[lines.length - 1])) lines.pop();
  if (!lines.length) return { error: "内容为空，请先复制装备文本" };

  // ---------- 头信息 ----------
  let itemClass = "", rarity = "normal", headerConsumed = 0;
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const l = lines[i];
    let m;
    if (!l) continue;
    if ((m = l.match(/^(?:Item Class|物品类别)[:：]\s*(.+)$/i))) { itemClass = m[1].trim(); headerConsumed = i + 1; continue; }
    if ((m = l.match(/^(?:Rarity|稀有度)[:：]\s*(.+)$/i))) {
      const raw = m[1].trim();
      rarity = RARITY_MAP[raw.toLowerCase()] || RARITY_MAP[raw] || "normal";
      headerConsumed = i + 1;
    }
  }

  // ---------- 第一段前的行：名称 + 基底 + 可能夹属性 ----------
  const firstDiv = lines.findIndex(isDivider);
  const headEnd = firstDiv === -1 ? lines.length : firstDiv;
  const head = lines.slice(headerConsumed, headEnd);
  const headStruct = []; // 名称块里夹着的属性行
  const nameCandidates = [];
  for (const l of head) {
    if (STRUCT_RE.test(l) || /^(Requirements|要求)[:：]?$/i.test(l)) headStruct.push(l);
    else nameCandidates.push(l);
  }

  const nameRaw = nameCandidates[0] || "";
  if (/^"/.test(nameRaw) || /^=/.test(nameRaw)) { if (rarity === "normal") rarity = "unique"; }
  const nameLine = nameRaw.replace(/^"+|"+$/g, "").replace(/^=+|={3,}$/g, "").trim();
  if (!nameLine) return { error: "没读到装备名，请确认复制的是完整物品文本" };
  const typeLine = nameCandidates[1] || "";

  // ---------- 基底识别 ----------
  let base = null;
  if (basesJson) {
    const idx = ZH_TO_EN_BASE;
    const tryNames = [nameLine, typeLine, itemClass].filter(Boolean);
    for (const cand of tryNames) {
      if (base) break;
      const segs = String(cand).split(/[·・]/).map((s) => s.trim()).filter(Boolean);
      base = idx.get(norm(cand)) || null;
      if (!base) for (let i = segs.length - 1; i >= 0 && !base; i--) base = idx.get(norm(segs[i])) || null;
    }
    if (!base) {
      const hay = norm([nameLine, typeLine].join(" "));
      base = (basesJson.bases || []).find((b) => (b.en && hay.includes(norm(b.en))) || (b.zh && hay.includes(norm(b.zh)))) || null;
    }
    if (!base) warnings.push("未认出装备基底，估价按通用基底计算");
  }

  const out = {
    name: nameLine, typeLine, itemClass, rarity, base,
    category: base ? base.category : "unknown",
    zhCategory: base ? base.zh_category : "未知",
    ilvl: null, quality: null, reqLevel: null,
    links: 0, socketCount: 0, socketColors: [],
    explicit: [], implicit: [], enchant: [],
    corrupted: false, unidentified: false, mirrored: false,
    warnings
  };

  // ---------- 结构化行（含名称块里夹的） ----------
  function applyStruct(line) {
    let m;
    if ((m = line.match(/^(?:Sockets|连线|插槽)[:：]\s*(.*)$/i))) {
      const groups = m[1].split(/\s+/).filter(Boolean);
      const lens = groups.map((g) => (g.match(/[RGBWAD]/gi) || []).length);
      out.links = lens.length ? Math.max(...lens) : 0;
      out.socketColors = (m[1].match(/[RGBWAD]/gi) || []).map((c) => ({ R: "红", G: "绿", B: "蓝", W: "白", A: "混沌", D: "深渊" }[c.toUpperCase()] || c));
      out.socketCount = out.socketColors.length;
      return true;
    }
    if ((m = line.match(/^(?:Item Level|物品等级)[:：]\s*(\d+)/i))) { out.ilvl = Number(m[1]); return true; }
    if ((m = line.match(/^(?:Quality|品质)[:：]\s*\+?(\d+)/i))) { out.quality = Number(m[1]); return true; }
    if ((m = line.match(/^(?:Requires|要求|需要)[^\d]*(?:Level|等级)[^\d]*(\d+)/i))) { out.reqLevel = Number(m[1]); return true; }
    if (/^(Corrupted|已腐化|已被腐化)/i.test(line)) { out.corrupted = true; return true; }
    if (/^(Mirrored|已镜像)/i.test(line)) { out.mirrored = true; return true; }
    if (/^(Unidentified|未鉴定)/i.test(line)) { out.unidentified = true; warnings.push("装备未鉴定，估价仅供参考"); return true; }
    return false;
  }

  for (const l of headStruct) {
    if (!applyStruct(l)) {
      // "Requirements Level 70" 这种同行写法
      const m = l.match(/(?:Level|等级)[^\d]*(\d+)/i);
      if (m) out.reqLevel = Number(m[1]);
    }
  }

  // ---------- 分段 ----------
  const blocks = [];
  let cur = [];
  for (let i = firstDiv === -1 ? lines.length : firstDiv; i < lines.length; i++) {
    if (isDivider(lines[i])) { if (cur.length) blocks.push(cur); cur = []; continue; }
    cur.push(lines[i]);
  }
  if (cur.length) blocks.push(cur);

  const isStructuralBlock = (b) => b.every((l) => STRUCT_RE.test(l) || /^(Requirements|要求)[:：]?$/i.test(l) || /^(Level|等级)[:：]?\s*\d+/i.test(l));
  const isModBlock = (b) => !isStructuralBlock(b) && b.some((l) => AFFIX_HINT_RE.test(l) || !STRUCT_RE.test(l));

  const structuralBlocks = [], modBlocks = [];
  for (const b of blocks) {
    if (isStructuralBlock(b)) structuralBlocks.push(b);
    else if (isModBlock(b)) modBlocks.push(b);
    else structuralBlocks.push(b);
  }
  for (const b of structuralBlocks) for (const l of b) applyStruct(l);

  // 隐式判定：暗金/魔法在有多段词条时，第一段是隐式；稀有通常是单段显式
  const hasImplicit = modBlocks.length >= 2 && (rarity === "unique" || rarity === "magic");
  const toEntry = (line) => ({
    text: line,
    value: firstNumber(line),
    negated: NEGATED_RE.test(line),
    match: matchAffix(line)
  });

  modBlocks.forEach((block, bi) => {
    const isEnchant = block.some((l) => /^(Enchantment|附魔)/i.test(l));
    const linesOf = block.filter((l) => !(/^(Enchantment|附魔)[:：]?$/i.test(l)));
    const entries = linesOf.map(toEntry);

    if (isEnchant) out.enchant.push(...entries);
    else if (bi === 0 && hasImplicit) out.implicit.push(...entries);
    else out.explicit.push(...entries);

    for (const e of entries) {
      if (!e.match && !AFFIX_HINT_RE.test(e.text)) warnings.push("无法识别的词条行：" + e.text.slice(0, 30));
    }
  });

  // 完全没有分隔符的 OCR 文本：按行猜词条
  if (!blocks.length) {
    for (const line of lines.slice(1)) {
      if (STRUCT_RE.test(line)) continue;
      const e = toEntry(line);
      if (e.match || AFFIX_HINT_RE.test(line)) out.explicit.push(e);
    }
    if (!out.explicit.length) warnings.push("这份文本没有分隔符也没有明显词条，可能是截图识别不全");
  }

  out.totalAffixCount = out.explicit.length + out.implicit.length + out.enchant.length;
  return out;
}

/** 词条 → 词缀表匹配（中英双语，取最长命中以区分 T1） */
export function matchAffix(line) {
  const hay = norm(line);
  let best = null, bestLen = 0;
  for (const a of AFFIXES) {
    for (const key of [a.zh, ...(a.zhAlt || []), a.en].filter(Boolean)) {
      const k = norm(key).replace(/[-_]$/, "");
      if (k.length >= 2 && hay.includes(k) && k.length > bestLen) { best = a; bestLen = k.length; }
    }
  }
  return best;
}
