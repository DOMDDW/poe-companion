# 行情代理（Cloudflare Worker）

前端不直连交易站和 poe.ninja（都没 CORS），统一走这个代理。

## 部署

```bash
cd worker
npm i -g wrangler
wrangler login
wrangler deploy
```

拿到 `https://poe-companion-market.<你>.workers.dev` 后，打开网页「更多 → 行情代理」填进去，点「测试连接」。

## 端点

- `GET /health` — 存活检查
- `GET /currency?game=poe1|poe2&league=赛季` — 通货换算（神圣/混沌）
- `GET /uniques?game=poe1|poe2&league=赛季&type=all` — 暗金中位价（五类合并）
- `GET /pob/:code` — pobb.in 短码换完整导出码

## 注意

- PoE1 的 poe.ninja 路径已验证；PoE2 的经济接口路径不稳定，Worker 会多路径尝试，全部失败返回 502 并带上游状态，前端显示「取不到行情」，不会编价。
- `wrangler.toml` 默认只允许 `https://domddw.github.io` 这个来源；换自定义域名时改 `ALLOW_ORIGIN`，不要长期保留 `*`。
- 想进一步防滥用可 `wrangler secret put PROXY_TOKEN`，但前端目前发的是匿名请求（未带 token），要同时改 `lib/market.js` 的请求头。
