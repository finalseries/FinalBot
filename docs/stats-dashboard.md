# 服务器统计网页版

状态：**第一版（只能看）已完成，测试版在 `bot-dev.yohaneowo.com`，稳定版在 `bot.yohaneowo.com`**（2026-12-24）。资料由 bot 收集，存在自己的 `data/stats.db`（见[功能地图](feature-map.md)的「服务器统计」）。功能参考 Statbot 的公开文档，不用它的代码、文字、素材或品牌。

## 放在哪里

就在这个 repo：它是 FinalBot 的一部分，跟 LINE bot 一样是自己的进程和容器。

```
浏览器 ──▶ web.ts（Express，8788）──▶ data/stats.db（SQLite，bot 每分钟写一次）
                 │
                 └──▶ Discord（登录、这个人管理哪些服务器）
```

- `web/`：页面。React、Tailwind、shadcn（base-nova）、Motion、Recharts；有自己的 `package.json`，建置结果 `web/dist` 由 `web.ts` 提供。
- `services/web/`：登录、权限、接口。统计只读，只写 API 密钥；服务器日志（`serverLog.ts`）读写 `data/server-log.db`；登录状态放在使用者自己的加密 cookie 里（AES-256-GCM，HttpOnly，最多 7 天）。
- 外观照 Apple 的设计：系统颜色、分组清单、侧边栏（手机是底部分页列）。颜色和圆角在 `web/src/index.css`，共用的清单、分段按钮和图标在 `web/src/components/group-list.tsx`、`segmented.tsx`。字体用系统的（Apple 装置是 San Francisco），不附带 Apple 的字体或图标。
- 给其他程式用的 API 在同一个服务的 `/api/v1`，见 [api.md](api.md)。
- 时间都照 `TIMEZONE`（默认台北）。
- 作者的正式网址 `bot.yohaneowo.com`。

## 谁能看

服务器拥有者，或有「管理员」「管理服务器」权限的人。统计要那个服务器开启了才有；日志的设定只要 bot 在里面就能打开。

1. 每次读取都在 `services/web/app.ts` 检查，不是只藏按钮；看不到的服务器和不存在的服务器回一样的 404。
2. 权限来自 Discord 的 `/users/@me/guilds`，最多沿用 5 分钟；Discord 说登录失效就清掉 cookie。
3. 只有「管理服务器」、不是管理员的人，不一定看得到每个频道，所以非公开频道不显示名称。
4. 建立和移除 API 密钥、改日志设定时不用快取，当场再问 Discord 一次；请求要带 `X-FinalBot` 标头，别的网站发不出来。
5. 开了 `/stats privacy` 的人在资料库里已经并入「无名」，页面上不会有。

## 服务器日志页

`/servers/<id>/log` 看记录，`/servers/<id>/log/settings` 改设定，跟 `/logger` 指令改的是同一份。

1. 默认保存 90 天（`DEFAULT_KEEP`），每个服务器可以改成 7、30 天、1 年、永久或不保存；bot 没有 `WEB_PUBLIC_URL` 时没人看得到，就不存。记录里有所有频道被删的讯息，所以只有拥有者和管理员能看、能改保存天数；只有「管理服务器」权限的人可以选频道，但只能选自己看得到的频道。
2. bot 自己不在网页的进程里：它把所在的服务器和开了哪些 intent 写进 `data/server-log.db`，网页才知道；频道清单和权限由网页用 `TOKEN` 向 Discord 查（最多沿用 10 秒）。没有 `TOKEN` 就没有日志页。
3. bot 每小时删掉过期的记录；查询本身也只给保存天数以内的。选永久的服务器，档案会一直变大。
4. 从网页改设定会写进 `web` 容器的日志；有开保存时，记录里也会多一笔「日志设定变更（网页）」。

## 出错、速度与保护

- **出错**：画面出错时显示说明和「重新载入」，不会整页空白；错误送到 `POST /api/client-errors`，写进 `web` 容器的日志（每分钟最多 30 笔）。更新后旧档案不见了，页面会自己重新载入一次。
- **速度**：图表与各分页打开时才下载；建置时先压好 `.br`、`.gz`（`web/vite.config.ts`），`app.ts` 直接送出。
- **保护**：每人每分钟最多 300 个请求（`services/web/limiter.ts`，API 密钥另计）；网址是 https 时加 HSTS。
- **健康检查**：`/healthz` 会真的读一次统计档，读不到就失败。
- **检查**：`npm run web:smoke`（`scripts/web-smoke.ts`，假资料来自 `scripts/web-sample.ts`）。加新页面时把它列进 `PAGES`。

## 上线需要什么

| 要做的事 | 在哪里 |
|---|---|
| 加 redirect：`https://<网址>/auth/callback`（测试和稳定的 application 各自加） | Discord Developer Portal → OAuth2 |
| `DISCORD_CLIENT_SECRET`、`WEB_PUBLIC_URL` | Doppler `stg`／`prd`（自己架设：`.env`，见 README「统计网页」） |
| 把网域指到 `web` 服务的 8788 | Coolify（和 DNS） |

少了任何一个变量，网页照样启动，只是写着「登录还没有设置好」。`web` 要和 bot 挂同一个 `bot-data` volume。

## 接下来

1. 成员页、个人与频道页（点排行里的名字进去）、CSV。
2. 开放给一般成员看：每个服务器一个设置，默认关闭。
3. 在网页改统计的设置（日志的已经可以）。

## 还没做的 Statbot 功能

| 功能 | 需要什么 |
|---|---|
| 邀请追踪（谁邀了谁） | 「管理服务器」权限、成员 intent |
| 表情与贴图统计 | 读讯息内容的 intent、反应事件 |
| 补回开启以前的讯息数 | 逐页读每个频道的历史，大服务器要很久 |
| 身分组条件组合、前几名、每天达标 | 只要加规则，等真的有人要再做 |
