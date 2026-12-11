// 行情客户端：所有请求都发给用户自建代理（worker/），前端不写死任何第三方代理。
// 没有配置代理时一律返回 null，由上层显示「离线估算」，绝不伪造价格。

const LS = "poe-companion.settings";
const CACHE = "poe-companion.market";

export function loadSettings() {
  try { return { proxyBase: "", league: "", game: "poe1", ...(JSON.parse(localStorage.getItem(LS) || "{}")) }; }
  catch { return { proxyBase: "", league: "", game: "poe1" }; }
}
export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  localStorage.setItem(LS, JSON.stringify(next));
  return next;
}

export const proxyBase = () => (loadSettings().proxyBase || "").trim().replace(/\/+$/, "");
export const marketEnabled = () => !!proxyBase();

function cacheGet(key) {
  try {
    const all = JSON.parse(localStorage.getItem(CACHE) || "{}");
    const hit = all[key];
    if (hit && Date.now() - hit.at < hit.ttl) return hit.data;
  } catch { /* ignore */ }
  return null;
}
function cacheSet(key, data, ttl) {
  try {
    const all = JSON.parse(localStorage.getItem(CACHE) || "{}");
    all[key] = { at: Date.now(), ttl, data };
    // 只留最近的 40 条，避免 localStorage 爆掉
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(0, 40);
    const trimmed = {};
    for (const k of keys) trimmed[k] = all[k];
    localStorage.setItem(CACHE, JSON.stringify(trimmed));
  } catch { /* 写入失败不影响主流程 */ }
}

async function call(path, { method = "GET", body = null } = {}) {
  const base = proxyBase();
  if (!base) throw new Error("未配置行情代理");
  const res = await fetch(base + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) throw new Error((data && (data.error || data.message)) || `代理返回 HTTP ${res.status}`);
  return data;
}

const leagueQuery = () => {
  const l = loadSettings().league.trim();
  return l ? `league=${encodeURIComponent(l)}&` : "";
};

/** 通货换算（神圣石 / 混沌石） */
export async function getCurrency(game = loadSettings().game, { force = false } = {}) {
  const key = `cur:${game}:${loadSettings().league}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return hit;
  }
  const data = await call(`/currency?${leagueQuery()}game=${game}`);
  const divine = data.divine?.chaos ?? data.divine?.chaosEquivalent ?? null;
  const out = {
    league: data.league || loadSettings().league || "默认赛季",
    divineInChaos: Number(divine) || null,
    chaosInDivine: 1,
    updated: data.updated || new Date().toISOString()
  };
  cacheSet(key, out, 30 * 60e3);
  return out;
}

/** 暗金行情表：name → { chaos, divine, low, high, sample } */
export async function getUniques(game = loadSettings().game, { force = false } = {}) {
  const key = `uni:${game}:${loadSettings().league}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return hit;
  }
  const data = await call(`/uniques?${leagueQuery()}game=${game}&type=all`);
  const items = data.items || {};
  const out = { league: data.league || "", items, updated: data.updated || new Date().toISOString() };
  cacheSet(key, out, 60 * 60e3);
  return out;
}

const norm = (s) => String(s || "").toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim();

/** 名称归一 + 前缀模糊匹配：游戏里复制的名字常带后缀（如 "Kaom's Heart (六连)"） */
export function buildMarketView(currency, uniques) {
  const table = uniques?.items || {};
  const keys = Object.keys(table);
  return {
    currency,
    updated: uniques?.updated || currency?.updated,
    findUnique(name) {
      const n = norm(name);
      if (!n) return null;
      if (table[name]) return { name, ...table[name] };
      const exact = keys.find((k) => norm(k) === n);
      if (exact) return { name: exact, ...table[exact] };
      const fuzzy = keys.find((k) => norm(k).startsWith(n) || n.startsWith(norm(k)));
      return fuzzy ? { name: fuzzy, ...table[fuzzy] } : null;
    }
  };
}

/** 拉一次完整行情视图；任一环节失败都整体降级为 null */
export async function loadMarket(game, { force = false } = {}) {
  if (!marketEnabled()) return null;
  try {
    const [currency, uniques] = await Promise.all([
      getCurrency(game, { force }),
      getUniques(game, { force })
    ]);
    return buildMarketView(currency, uniques);
  } catch {
    return null;
  }
}

export function freshness(iso) {
  if (!iso) return "未知";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return String(iso);
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} 小时前` : `${Math.round(h / 24)} 天前`;
}
