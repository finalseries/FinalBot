# 服务器统计网页版

状态：**第一版（只能看）已完成，还没上线**（2026-12-24）。资料由 bot 收集、存在 admin（见[功能地图](feature-map.md)的「服务器统计」）。功能参考 Statbot 的公开文档，不用它的代码、文字、素材或品牌。

## 放在哪里

就在这个 repo：它是 FinalBot 的一部分，跟 LINE bot 一样是自己的进程和容器。

```
浏览器 ──▶ web.ts（Express，8788）──▶ admin /api/v1/bot/internal/stats
                 │
                 └──▶ Discord（登录、这个人管理哪些服务器）
```

- `web/`：页面。React、Tailwind、shadcn（base-nova）、Motion、Recharts；有自己的 `package.json`，建置结果 `web/dist` 由 `web.ts` 提供。
- `services/web/`：登录、权限、接口。没有资料库；登录状态放在使用者自己的加密 cookie 里（AES-256-GCM，HttpOnly，最多 7 天）。
- 正式网址 `bot.yohaneowo.com`。

## 谁能看

服务器拥有者，或有「管理员」「管理服务器」权限的人，而且那个服务器开启了统计。

1. 每次读取都在 `services/web/app.ts` 检查，不是只藏按钮；看不到的服务器和不存在的服务器回一样的 404。
2. 权限来自 Discord 的 `/users/@me/guilds`，最多沿用 5 分钟；Discord 说登录失效就清掉 cookie。
3. 只有「管理服务器」、不是管理员的人，不一定看得到每个频道，所以非公开频道不显示名称。
4. 开了 `/stats privacy` 的人在资料库里已经并入「无名」，页面上不会有。

## 上线需要什么

| 要做的事 | 在哪里 |
|---|---|
| 加 redirect：`https://<网址>/auth/callback`（测试和稳定的 application 各自加） | Discord Developer Portal → OAuth2 |
| `DISCORD_CLIENT_SECRET`、`WEB_SESSION_SECRET`、`WEB_PUBLIC_URL` | Doppler `stg`／`prd` |
| 把网域指到 `web` 服务的 8788 | Coolify（和 DNS） |

少了任何一个变量，网页照样启动，只是写着「登录还没有设置好」。admin 要先上线（热力图的接口 `GET /guilds/{id}/heatmap` 在那边）。

## 接下来

1. 成员页、个人与频道页（点排行里的名字进去）、CSV。
2. 开放给一般成员看：每个服务器一个设置，默认关闭。
3. 在网页改设置。放最后：指令已经能做，而网页要多一层当场确认权限和操作记录。

## 还没做的 Statbot 功能

| 功能 | 需要什么 |
|---|---|
| 邀请追踪（谁邀了谁） | 「管理服务器」权限、成员 intent |
| 表情与贴图统计 | 读讯息内容的 intent、反应事件 |
| 补回开启以前的讯息数 | 逐页读每个频道的历史，大服务器要很久 |
| 身分组条件组合、前几名、每天达标 | 只要加规则，等真的有人要再做 |
