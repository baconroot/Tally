<p align="center">
  <img src="assets/readme-cover.png" alt="Tally" width="100%" />
</p>

<h1 align="center">Tally</h1>

<p align="center">
  支持个人多账本与多人分组协同的记账 Web / PWA 应用。<br />
  适配桌面端与手机端，基于 Cloudflare Workers、Pages、D1、KV 与 Durable Objects 构建。
</p>

<p align="center">
  <a href="https://tally.baconroot.com"><strong>在线访问 → tally.baconroot.com</strong></a>
</p>

---

## 功能

- **个人与多人分组**：每个账号自带独立的个人空间（支持多账本），同时可像微信一样加好友、拉群创建多个多人分组，各分组的数据、成员、头像和币种完全隔离。
- **记账与日历**：支持支出、收入、转账、退款冲抵，内置四则运算计算器键盘、二级分类管理（IconPark 线性图标 + Emoji）、多标签、模板、小票附件（R2）与收支日历。
- **资产与清算**：多币种账户管理与余额校准；多人分组内置**垫付报销核销**与**均摊 / 按额 / 按比例分摊平账**，自动计算最少转账次数。
- **统计报表**：按月 / 按年查看收支柱状图、分类环形图、净资产趋势、成员支出排行与多币种汇总。
- **实时同步与备份**：通过 Durable Objects WebSocket 实现多端毫秒级同步与在线状态；支持 CSV 导入导出、周期自动记账（Cron）、操作日志、回收站恢复与 R2 云端快照备份。
- **API 密钥、CLI 与 MCP**：支持在「设置 → API 密钥与 MCP」签发细粒度密钥（只读 / 记账读写 / 完全管理，可限定空间与有效期），直接接入云端 MCP（`https://tally.baconroot.com/api/mcp`）或使用内置 `tally` CLI 让 AI Agent 直接记账与查账。

## CLI 与 MCP 接入

在网页端「设置 → API 密钥与 MCP」生成 `tly_live_...` 密钥后：

```json
{
  "mcpServers": {
    "tally": {
      "url": "https://tally.baconroot.com/api/mcp",
      "headers": {
        "Authorization": "Bearer tly_live_xxxxxxxx"
      }
    }
  }
}
```

命令行使用：

```bash
cd cli && npm link
tally login --key "tly_live_xxxxxxxx"
tally spaces
tally add expense 38.5 -c 餐饮 -a 微信零钱 -n "午饭"
tally stats --month 2026-12 --json
```

## 本地运行

需要 Node.js 20+：

```bash
npm install
npm run db:migrate:local
npm run dev
```

打开 `http://localhost:5173` 即可使用（Vite 将 `/api` 和 `/ws` 代理至本地 Wrangler 端口 `8787`）。

## 部署到 Cloudflare

后端（Worker + Durable Objects + Cron）和前端（Cloudflare Pages）均可在 Cloudflare 免费套餐下运行；头像、票据与快照在未开通 R2 时自动使用 KV 二进制存储，开通 R2 后取消 `wrangler.jsonc` 中的 `r2_buckets` 注释即可无缝切换：

```bash
# 1. 登录 Cloudflare 并创建存储资源
npx wrangler login
npx wrangler d1 create tally-db
npx wrangler kv namespace create APP_KV

# 2. 将返回的 D1 database_id 和 KV id 填入 wrangler.jsonc，按需配置 Turnstile / Resend 密钥并部署 Worker
npx wrangler secret put TURNSTILE_SECRET_KEY   # 可选：启用 Cloudflare Turnstile 人机验证
npx wrangler secret put RESEND_API_KEY         # 可选：启用 Resend 注册邮箱验证码
npm run db:migrate:remote
npm run deploy

# 3. 创建并部署 Cloudflare Pages（在 Pages 设置中绑定 Service Binding：API_WORKER -> tally）
npx wrangler pages project create tally-book --production-branch=main
npm run deploy:pages
```

## 技术栈

| 模块 | 方案 |
| :--- | :--- |
| 前端 | React 19 · TypeScript · Tailwind CSS v4 · TanStack Query · Recharts · IconPark |
| 后端 | Hono · Zod · Cloudflare Workers & Pages Functions |
| 存储与同步 | Cloudflare D1（账单/关系数据）· KV（会话与汇率缓存）· R2（头像/票据/备份）· Durable Objects（实时同步） |
