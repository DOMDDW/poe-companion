# 安全策略

## 支持范围

只维护 `main` 上的最新静态站与 `worker/` 最新部署配置。旧分支、旧 Pages 快照和旧 Worker 部署不再单独维护。

## 私密报告漏洞

请使用本仓库的 GitHub 私密漏洞报告：

**Security → Advisories → Report a vulnerability**

不要先开公开 Issue，也不要在 Issue 里贴可利用细节、账号信息或完整利用代码。报告时请尽量附上：

- 受影响页面或 Worker 端点
- 复现步骤
- 影响范围（例如 XSS、代理被滥用、数据被篡改）
- 你建议的修复方式（可选）

## 安全边界

- 静态站不收集账号、密码或游戏 Cookie；构筑和价格覆盖只存在浏览器 `localStorage`。
- 行情代理默认只允许站点来源；自建部署时请把 `ALLOW_ORIGIN` 设为实际站点源，必要时再设置 `PROXY_TOKEN`。
- 仓库不保存 PAT、Cookie、Cloudflare 密钥或签名私钥。
- GitHub Actions 只申请完成各自任务所需的最小权限；第三方 Action 固定到具体 commit。

## 范围外

- 流放之路游戏本体、官方交易站、poe.ninja 等第三方服务的问题
- 社会工程、钓鱼、账号被盗等非本项目代码问题
- 需要物理接触用户设备才能利用的问题

## 维护者

@DOMDDW
