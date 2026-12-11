/**
 * 流放配装台 · 行情代理（Cloudflare Worker）
 *
 * 为什么要这一层：pathofexile.com 与 poe.ninja 都不返回 CORS 头（前者还带 Cloudflare 校验），
 * 浏览器直连必然失败。代理统一出口，顺便做 TTL 缓存，避免把用户 IP 打进限流名单。
 *
 * 端点：
 *   GET /health
 *   GET /currency?game=poe1|poe2&league=xxx
 *   GET /uniques?game=poe1|poe2&league=xxx&type=all
 *   GET /pob/:code                 pobb.in 短码 → 完整导出码
 *
 * 说明：PoE2 的经济接口路径与 PoE1 不同，且随时可能调整；这里对 PoE2 做了
 * 多路径尝试，全部失败时返回明确的 502 + 上游状态，前端会显示「取不到行情」而不是假数据。
 */

const UA = "PoeCompanionCN/1.0 (personal build price helper)";
const NINJA = "https://poe.ninja/api/data";
const TRADE = "https://www.pathofexile.com/api/trade";

const UNIQUE_TYPES = ["UniqueArmour", "UniqueWeapon", "UniqueAccessory", "UniqueFlask", "UniqueJewel"];

const cache = new Map();
const now = () => Date.now();

function withCache(key, ttl, producer) {
  const hit = cache.get(key);
  if (hit && now() - hit.at < ttl) return Promise.resolve(hit.data);
  return producer().then((data) => {
    cache.set(key, { at: now(), ttl, data });
    if (cache.size > 150) {
      [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 75).forEach(([k]) => cache.delete(k));
    }
    return data;
  });
}

const cors = (env) => ({
  "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Access-Control-Max-Age": "86400"
});

function json(data, status, env, cacheControl = "no-store") {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cacheControl, ...cors(env) }
  });
}

async function upstream(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, cf: { cacheTtl: 0 } });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  if (!res.ok) {
    const err = new Error(`上游 ${res.status}`);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

/** PoE1 走已验证的路径；PoE2 依次尝试几种常见的经济接口形态 */
async function currencyOverview(game, league) {
  const q = (s) => `${NINJA}/${s}${league ? `?league=${encodeURIComponent(league)}&type=Currency` : "?type=Currency"}`;
  const candidates = game === "poe2"
    ? [`currencyoverview?league=${encodeURIComponent(league || "Standard")}&type=Currency&game=poe2`,
       `poe2/currencyoverview?league=${encodeURIComponent(league || "Standard")}&type=Currency`]
    : [q("currencyoverview").replace(NINJA + "/", "")];

  let lastErr = null;
  for (const path of candidates) {
    try {
      const data = await upstream(`${NINJA}/${path}`);
      return normalizeCurrency(data, league);
    } catch (e) { lastErr = e; }
  }
  const err = new Error(lastErr ? `行情接口不可用（${lastErr.message}）` : "行情接口不可用");
  err.status = 502;
  err.body = lastErr?.body || null;
  throw err;
}

function normalizeCurrency(data, league) {
  const lines = (data.lines || []).map((l) => ({
    name: l.currencyTypeName,
    chaos: l.chaosEquivalent ?? (l.pay?.value ? 1 / l.pay.value : null),
    sample: l.pay?.count ?? l.receive?.count ?? 0
  }));
  const get = (n) => lines.find((l) => l.name === n) || null;
  return {
    league: data.league || league || "",
    divine: get("Divine Orb"),
    chaos: get("Chaos Orb"),
    lines: lines.slice(0, 80),
    updated: new Date(now()).toISOString()
  };
}

async function uniqueType(game, league, type) {
  const base = `${NINJA}/itemoverview?` + (league ? `league=${encodeURIComponent(league)}&` : "") + `type=${encodeURIComponent(type)}` + (game === "poe2" ? "&game=poe2" : "");
  const data = await upstream(base);
  return (data.lines || []).map((l) => ({
    name: l.name,
    baseType: l.baseType || "",
    chaos: l.chaosValue ?? null,
    divine: l.divineValue ?? null,
    count: l.count ?? 0,
    variant: l.variant || ""
  })).filter((x) => x.name && Number.isFinite(x.chaos));
}

async function uniquesMerged(game, league, type) {
  const types = type && type !== "all" ? [type] : UNIQUE_TYPES;
  const settled = await Promise.allSettled(types.map((t) => uniqueType(game, league, t)));
  const rows = [];
  for (const s of settled) if (s.status === "fulfilled") rows.push(...s.value);
  if (!rows.length) {
    const first = settled.find((s) => s.status === "rejected");
    const err = new Error("未取到暗金行情" + (first ? `（${first.reason?.message || ""}）` : ""));
    err.status = 502;
    throw err;
  }

  const byName = new Map();
  for (const r of rows) {
    const list = byName.get(r.name) || [];
    list.push(r);
    byName.set(r.name, list);
  }
  const items = {};
  for (const [name, list] of byName) {
    const sorted = [...list].sort((a, b) => a.chaos - b.chaos);
    const mid = sorted[Math.floor(sorted.length / 2)];
    items[name] = {
      chaos: mid.chaos,
      divine: mid.divine,
      low: sorted[0].chaos,
      high: sorted[sorted.length - 1].chaos,
      variants: sorted.length,
      sample: sorted.reduce((n, x) => n + (x.count || 0), 0)
    };
  }
  return { league: league || "", items, rows: rows.length, updated: new Date(now()).toISOString() };
}

async function pobFull(code) {
  if (!/^[A-Za-z0-9_-]{3,24}$/.test(code)) throw Object.assign(new Error("短码格式不合法"), { status: 400 });
  const res = await fetch(`https://pobb.in/api/v2/build/${code}/full`, { headers: { "User-Agent": UA, Accept: "text/plain" } });
  if (!res.ok) throw Object.assign(new Error("pobb.in 返回 " + res.status), { status: 502 });
  const text = (await res.text()).trim();
  if (!text) throw Object.assign(new Error("pobb.in 未返回导出码"), { status: 502 });
  return { code: text };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });

    if (env.PROXY_TOKEN) {
      const auth = request.headers.get("Authorization") || "";
      if (auth !== "Bearer " + env.PROXY_TOKEN) return json({ error: "unauthorized" }, 401, env);
    }

    const game = (url.searchParams.get("game") || "poe1") === "poe2" ? "poe2" : "poe1";
    const league = (url.searchParams.get("league") || env.DEFAULT_LEAGUE || "").trim();

    try {
      if (path === "/health") return json({ ok: true, game, ts: new Date(now()).toISOString() }, 200, env);

      if (path === "/currency") {
        const data = await withCache(`cur:${game}:${league}`, 10 * 60e3, () => currencyOverview(game, league));
        return json(data, 200, env, "public, max-age=300");
      }

      if (path === "/uniques") {
        const type = url.searchParams.get("type") || "all";
        const data = await withCache(`uni:${game}:${league}:${type}`, 20 * 60e3, () => uniquesMerged(game, league, type));
        return json(data, 200, env, "public, max-age=600");
      }

      if (path.startsWith("/pob/")) {
        const code = path.slice(5);
        const data = await withCache("pob:" + code, 60 * 60e3, () => pobFull(code));
        return json(data, 200, env, "public, max-age=3600");
      }

      if (path === "/trade/search") return json({ error: "当前版本未启用交易搜索", hint: `可用 ${TRADE}/search 手动查` }, 501, env);

      return json({ error: "未知端点", path }, 404, env);
    } catch (e) {
      const status = e.status >= 400 && e.status < 600 ? e.status : 502;
      return json({ error: e.message || "上游请求失败", upstreamStatus: e.status || null, detail: e.body || null }, status, env);
    }
  }
};
