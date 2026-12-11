// 行情客户端：全部请求发给用户自建代理（worker/），前端不直连任何第三方。
//
// 2026-12 起 poe.ninja 的免费接口已下线，价格改走官方交易站：
//   /rate    通货换算（1 神圣 = ? 混沌）
//   /prices  按暗金名字批量取「混沌石挂单中位价」
// 没配代理、或某件没挂单时一律返回 null，由上层显示「需手动定价」，绝不伪造价格。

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
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(0, 60);
    const trimmed = {};
    for (const k of keys) trimmed[k] = all[k];
    localStorage.setItem(CACHE, JSON.stringify(trimmed));
  } catch { /* 写满不影响主流程 */ }
}

async function call(path) {
  const base = proxyBase();
  if (!base) throw new Error("未配置行情代理");
  const res = await fetch(base + path);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* 非 JSON */ }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || `代理返回 HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

const leagueQuery = () => {
  const l = loadSettings().league.trim();
  return l ? `league=${encodeURIComponent(l)}&` : "";
};

/** 通货换算：1 神圣 = 多少混沌 */
export async function getCurrency(game = loadSettings().game, { force = false } = {}) {
  const key = `rate:${game}:${loadSettings().league}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return hit;
  }
  const data = await call(`/rate?${leagueQuery()}game=${game}`);
  const out = {
    league: data.league || loadSettings().league || "Standard",
    divineInChaos: Number(data.divineInChaos) || null,
    sample: data.sample || 0,
    updated: data.updated || new Date().toISOString()
  };
  cacheSet(key, out, 15 * 60e3);
  return out;
}

/**
 * 行情视图。
 * @returns {null | { game, league, currency:{divineInChaos}, updated, prices(names): Promise<Object> }}
 */
export async function loadMarket(game, { force = false } = {}) {
  if (!marketEnabled()) return null;

  let currency = { divineInChaos: null };
  let updated = new Date().toISOString();
  try {
    const rate = await getCurrency(game, { force });
    currency = { divineInChaos: rate.divineInChaos };
    updated = rate.updated;
  } catch {
    // 比价失败不影响按件查价
  }

  return {
    game,
    league: loadSettings().league || "Standard",
    currency,
    updated,
    /** 批量取价：一次导入只打一趟代理，单件失败不影响其它 */
    async prices(names, { force: forcePrices = false } = {}) {
      const out = {};
      const list = [...new Set(names.filter(Boolean))];
      if (!list.length) return out;

      const pending = [];
      for (const n of list) {
        const hit = forcePrices ? null : cacheGet(`p:${game}:${loadSettings().league}:${n}`);
        if (hit) out[n] = hit;
        else pending.push(n);
      }
      if (!pending.length) return out;

      try {
        const data = await call(`/prices?${leagueQuery()}game=${game}&names=${encodeURIComponent(pending.join("||"))}`);
        for (const [name, one] of Object.entries(data.items || {})) {
          const rec = {
            chaos: Number.isFinite(one.chaos) ? one.chaos : null,
            sample: one.sample || 0,
            low: one.low ?? null,
            high: one.high ?? null,
            total: one.total || 0,
            error: one.error || null
          };
          out[name] = rec;
          if (!rec.error) cacheSet(`p:${game}:${loadSettings().league}:${name}`, rec, 20 * 60e3);
        }
      } catch (e) {
        for (const n of pending) out[n] = { chaos: null, sample: 0, error: e.message };
      }
      return out;
    }
  };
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
