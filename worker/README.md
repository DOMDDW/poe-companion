# 行情代理（Cloudflare Worker）

前端不直连交易站（没 CORS），统一走这个代理。

## 部署（网页版，最快）

1. 打开 https://dash.cloudflare.com → Workers & Pages → Create → Worker
2. 命名 `poe-companion-market` → Deploy
3. Edit code → 删掉默认代码 → 粘贴 `worker/src/index.js` 全文 → Deploy
4. 把 `https://poe-companion-market.xxx.workers.dev` 填进网页「更多 → 行情代理」

## 部署（命令行）

```bash
npm i -g wrangler
wrangler login
cd worker
wrangler deploy
```

## 端点

- `GET /health?game=poe1` — 存活 + 上游可达性
- `GET /leagues?game=poe1` — 联赛列表
- `GET /rate?league=Standard` — 1 神圣 = ? 混沌（挂单中位）
- `GET /price?game=poe1&league=Standard&name=Kaom's Heart` — 单件暗金价
- `GET /prices?game=poe1&league=Standard&names=a||b||c` — 批量（逐件串行，单件失败不影响其它）
- `GET /pob/:code` — pobb.in 短码换完整导出码

## 数据源与边界

- 价格来自 **官方交易站** `/api/trade/**`，只统计「混沌石定价 + 在线」的挂单，取中位数，同时返回最低/最高，不是估价模型。
- poe.ninja 的免费接口已于 2026-12 下线（`/api/data/*` 全部 404），本项目不再依赖它。
- **流放 2**：`/api/trade2/**` 对匿名请求一律返回 0 条（需登录会话），所以直接返回 501 + 说明，前端显示「需手动定价」，不编数字。
- 匿名调用交易站有限流，Worker 内做 15 分钟缓存 + 逐件 260ms 间隔，被 429 就停下返回已取到的部分。
- 可选：`wrangler secret put PROXY_TOKEN` 后，请求需带 `?token=`；再设 `ALLOW_ORIGIN` 限制来源。
