/**
 * 流放配装台 · 行情代理（Cloudflare Worker）
 *
 * 为什么要这一层：pathofexile.com 不返回 CORS 头，浏览器无法直连官方交易站。
 *
 * 数据源（2026-12 实测）：
 *   - 流放 1：官方交易站 /api/trade/**（按名字查暗金挂单，能取到真实成交区间）
 *   - 通货换算：/api/trade/exchange/**（神圣 ↔ 混沌，取中位）
 *   - 流放 2：/api/trade2/** 对匿名请求一律返回 0 条（需登录会话），
 *     这里明确返回 501 + 说明，前端据此显示「需手动定价」，绝不编价。
 *
 * 端点：
 *   GET /health?game=poe1|poe2
 *   GET /leagues?game=poe1
 *   GET /rate?league=Standard
 *   GET /price?game=poe1&league=Standard&name=Kaom's%20Heart
 *   GET /prices?game=poe1&league=Standard&names=a||b||c
 *   GET /pob/:code            pobb.in 短码 → 完整导出码
 */

const UA = "PoeCompanionCN/1.1 (personal build price helper; github.com/DOMDDW)";
const TRADE = "https://www.pathofexile.com/api/trade";
const TRADE2 = "https://www.pathofexile.com/api/trade2";

const cache = new Map();
const now = () => Date.now();

function withCache(key, ttl, producer) {
  const hit = cache.get(key);
  if (hit && now() - hit.at < ttl) return Promise.resolve(hit.data);
  return producer().then((data) => {
    cache.set(key, { at: now(), ttl, data });
    if (cache.size > 300) {
      [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 150).forEach(([k]) => cache.delete(k));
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      "User-Agent": UA,
      "Accept": "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {})
    }
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
  if (!res.ok) {
    const err = new Error(`上游 ${res.status}`);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

const leagueOrDefault = (league, env) => (league || env.DEFAULT_LEAGUE || "Standard").trim();

/** 只收混沌石定价的挂单，避免把「1.2 神圣」当成 1.2 混沌 */
const searchBody = (name) => ({
  query: {
    status: { option: "online" },
    name,
    stats: [{ type: "and", filters: [] }],
    filters: { trade_filters: { filters: { price: { option: "chaos" } } } }
  },
  sort: { price: "asc" }
});

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 单件暗金：搜索 → 取前 10 条 → 拉详情 → 算混沌中位 */
async function priceUnique(game, league, name) {
  if (game === "poe2") {
    const err = new Error("流放 2 交易站不接受匿名查询，暂无法自动取价");
    err.status = 501;
    throw err;
  }
  const search = await req(`${TRADE}/search/${encodeURIComponent(league)}`, {
    method: "POST",
    body: JSON.stringify(searchBody(name))
  });
  if (!search.result || !search.result.length) {
    return { name, chaos: null, sample: 0, low: null, high: null, total: 0, league };
  }
  const ids = search.result.slice(0, 10);
  await sleep(120);
  const fetched = await req(`${TRADE}/fetch/${ids.join(",")}?query=${search.id}`);
  const prices = [];
  for (const entry of fetched.result || []) {
    const p = entry.listing?.price;
    if (!p) continue;
    if (p.currency === "chaos") prices.push(p.amount);
  }
  const mid = median(prices);
  return {
    name,
    chaos: mid == null ? null : Math.round(mid),
    sample: prices.length,
    low: prices.length ? Math.round(Math.min(...prices)) : null,
    high: prices.length ? Math.round(Math.max(...prices)) : null,
    total: search.total || 0,
    league
  };
}

/** 通货兑换：1 神圣 = 多少混沌（取挂单中位） */
async function divineRate(game, league) {
  if (game === "poe2") {
    const err = new Error("流放 2 通货比价同样需要登录会话");
    err.status = 501;
    throw err;
  }
  const data = await req(`${TRADE}/exchange/${encodeURIComponent(league)}`, {
    method: "POST",
    body: JSON.stringify({
      query: { status: { option: "online" }, have: ["divine"], want: ["chaos"] },
      sort: { have: "asc" },
      engine: "new"
    })
  });
  const rates = [];
  for (const offer of Object.values(data.result || {})) {
    const o = offer.listing?.offers?.[0];
    if (!o) continue;
    // 对方出混沌、要神圣：1 神圣 ≈ 混沌数量 / 神圣数量
    if (o.exchange.currency === "divine" && o.item.currency === "chaos") {
      rates.push(o.item.amount / Math.max(1, o.exchange.amount));
    }
  }
  const mid = median(rates);
  return {
    league,
    divineInChaos: mid == null ? null : Math.round(mid),
    sample: rates.length,
    updated: new Date(now()).toISOString()
  };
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
      const token = url.searchParams.get("token") || auth.replace(/^Bearer\s+/i, "");
      if (token !== env.PROXY_TOKEN) return json({ error: "unauthorized" }, 401, env);
    }

    const game = (url.searchParams.get("game") || "poe1") === "poe2" ? "poe2" : "poe1";
    const league = leagueOrDefault(url.searchParams.get("league"), env);

    try {
      if (path === "/health") {
        const out = { ok: true, game, league, ts: new Date(now()).toISOString() };
        try {
          const lg = await req(`${TRADE}/data/leagues`);
          out.poe1Leagues = (lg.result || []).length;
          out.poe1 = true;
        } catch (e) {
          out.poe1 = false;
          out.poe1Error = e.message;
        }
        out.poe2 = false;
        out.poe2Note = "流放 2 交易站需登录会话，本项目不做自动取价";
        return json(out, 200, env);
      }

      if (path === "/leagues") {
        const data = await withCache(`leagues:${game}`, 60 * 60e3, async () => {
          const lg = await req(`${game === "poe2" ? TRADE2 : TRADE}/data/leagues`);
          return (lg.result || []).map((l) => l.id);
        });
        return json({ game, leagues: data }, 200, env, "public, max-age=1800");
      }

      if (path === "/rate") {
        const data = await withCache(`rate:${game}:${league}`, 10 * 60e3, () => divineRate(game, league));
        return json(data, 200, env, "public, max-age=300");
      }

      if (path === "/price") {
        const name = (url.searchParams.get("name") || "").trim();
        if (!name) return json({ error: "缺少 name" }, 400, env);
        const data = await withCache(`p:${game}:${league}:${name}`, 15 * 60e3, () => priceUnique(game, league, name));
        return json(data, 200, env, "public, max-age=600");
      }

      if (path === "/prices") {
        const names = (url.searchParams.get("names") || "").split("||").map((s) => s.trim()).filter(Boolean).slice(0, 20);
        if (!names.length) return json({ error: "缺少 names" }, 400, env);
        const items = {};
        let failed = 0;
        for (const name of names) {
          try {
            const one = await withCache(`p:${game}:${league}:${name}`, 15 * 60e3, () => priceUnique(game, league, name));
            items[name] = one;
          } catch (e) {
            failed++;
            items[name] = { name, chaos: null, error: e.message };
            if (e.status === 429) break; // 被限流就不再硬打
          }
          await sleep(260);
        }
        return json({ league, items, failed, updated: new Date(now()).toISOString() }, 200, env, "public, max-age=300");
      }

      if (path.startsWith("/pob/")) {
        const code = path.slice(5);
        const data = await withCache("pob:" + code, 60 * 60e3, () => pobFull(code));
        return json(data, 200, env, "public, max-age=3600");
      }

      return json({ error: "未知端点", path }, 404, env);
    } catch (e) {
      const status = e.status >= 400 && e.status < 600 ? e.status : 502;
      return json({ error: e.message || "上游请求失败", upstreamStatus: e.status || null, detail: e.body || null }, status, env);
    }
  }
};
