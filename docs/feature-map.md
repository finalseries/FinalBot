# FinalBot 功能地图

给改这个 repo 的人或 AI 看的短地图：每个功能一行，写「使用者怎么走到、程序在哪、怎么确认没坏、踩过的坑」。改之前先看这里，不用重翻整个 repo。

- 部署名称、资料卷和旧版升级见[改名与回退步骤](rename.md)。下表引用的历史记录保留原文件名。
- 这里只写**功能怎么走、在哪、怎么验**；改完要交什么证据看 `docs/verification.md`，环境与约定看 `AGENTS.md`，使用者说明看 `README.md`。
- 「怎么验证」里的命令都在 repo 根目录跑，不连 Discord／LINE、不需要 Doppler。`V1`～`V7` 的全文与预期输出在表格下面。
- 标「未验证」＝写这份地图时没有实际跑过；标「待查证」＝没查到答案。两种都不要当成事实。
- 本机 `npm run dev`（`scripts/dev.ts`）不只起 Discord bot：dev 配置有 LINE 凭证时还会起 Cloudflare tunnel 与 LINE bot（:8787），没设 `XHS_API_URL` 时再起 XHS-Downloader 容器（:5556）；`npm run dev:dc` 只起 Discord bot。出处是脚本开头的注释，**未验证**（写地图时没有实际启动）。
- 新增、搬动功能或入口时同步改这一页；坑只收有出处的（文档、代码行，或站长知识库 `raw/inbox/` 的档名）。

## 地图

| 功能 | 使用者怎么走到 | 入口档案／目录 | 怎么验证没坏 | 常见陷阱（出处） |
|---|---|---|---|---|
| 自动解析链接（Discord） | 在已订阅的服务器频道或其讨论串贴支持的链接；私信用 `/x`；一则最多处理 3 条 | `index.ts`（`MessageCreate`）→ `services/autoParseChannels.ts` → `services/mediaPost.ts`（`autoParseMessage`） | `node --test test/media-post.test.js` → 4 pass。真实贴链接：未验证（要测试 bot，见 `docs/verification.md`） | 要 `MEDIA_AUTO_DOWNLOAD=true` 且 Portal 打开 Message Content Intent，否则登录失败（`README.md`「Discord 设置」）。下载名额（2 个）满时不回话，只记 busy（`autoParseMessage`） |
| 解析进度与去重 | 自动解析和右键解析超过 5 秒加 ⏳，结束移除。三个入口共用同一频道或私信中正在处理的链接 | `services/mediaProgress.ts`（`postMediaBatch`） | `node --test test/media-progress.test.js` | 只在当前进程内去重，不请求短网址跳转。`/x` 没有原消息，沿用进度回复 |
| 成功后删原讯息 | 只有「每条都贴成功、链接 ≤ 3 且全部处理、讯息只有链接、bot 可删」才删 | `services/mediaPost.ts`（`handledAll`）、`services/media.ts`（`isOnlyMediaUrls`） | `node --test test/media-progress.test.js`，含重复、部分失败、夹文字、超过 3 条 | 跳过正在处理的链接不算成功。私信里 bot 删不了用户讯息（`README.md`「其他限制」） |
| 频道自动解析订阅 | `/auto-parse on`、`off`、`list`；开关需要目标频道的管理频道权限 | `commands/utility/auto-parse.ts`、`services/autoParseChannels.ts`、`data/auto-parse-channels.json` | `node --test test/auto-parse-channels.test.js` → 13 pass；V1 → `auto-parse global` | 上线时所有频道默认关闭。本机、Coolify 测试与正式环境各用自己的数据目录；重启保留，删除 volume 会丢失。用 list 在 Discord 查看，admin 不保存订阅 |
| `/x` 与右键「解析链接」 | 任何地方输入 `/x url:<链接>`，或右键讯息 →「应用 → 解析链接」（可用户安装，朋友私信里也能用） | `commands/utility/x.ts`、`commands/utility/parse-link.ts` → `services/mediaPost.ts`（`postMediaForInteraction`） | `V1` → 清单里有 `x global`、`解析链接 global`。真实入口：未验证 | 改了指令定义要跑 `npm run deploy:dev`，开发者不自己登入测试 bot（`docs/verification.md`） |
| 站点解析与退回阶梯 | 上面三个入口共用；支持 TikTok、Facebook、Instagram、小红书、YouTube 普通影片和 Shorts、B站、Threads、X | `services/media.ts`（`SUPPORTED_SITES`）、`services/sites/`（各站点）、`services/sites/chain.ts`（阶梯）、`deadline.ts`（时限） | `V2` → `YouTube`、`X`、`null`；`node --test test/fallback-chain.test.js test/ytdlp-args.test.js` → 31 pass。`test/ytdlp-stub.test.js` 本机 5 项全跳过（要 Linux），dev 容器里的结果：未验证 | **退回只能放 `chain.ts`**（`docs/verification.md`「空影片自动重试契约」）。本机没有 yt-dlp，真实下载只能在 dev 容器做；`mweb` 客户端升级 yt-dlp 后要重验（`docs/verification.md`）。各站点固定测试链接还没定（`2026-11-17-0831-yohaneowo-bot测试服务器核对与测试连结提议.md`） |
| 空影片守门 | 使用者看到「解析失败」而不是空档；失败不算 posted | `services/sites/video.ts`（`fitVideoToLimit`、`MIN_VIDEO_BYTES`）、`services/sites/errors.ts`、`services/media.ts` | `node --test test/empty-file.test.js` → 6 pass | 「已补防护」不等于「根因已消除」；Facebook、Instagram 遇空影片会静默改发封面（`docs/verification.md`「已知取舍」；`2026-11-17-0851-yohaneowo-bot空影片自动重试实作完成待复核.md`） |
| LinkHub 优先与动图 GIF | 设了 `LINKHUB_API_URL`／`LINKHUB_API_KEY` 时先问 LinkHub（Facebook 例外：先用本机 yt-dlp，LinkHub 的 Cobalt 会给错影片）；X 的动图发循环 GIF | `services/sites/linkhub.ts` | `node --test test/linkhub-gif.test.js test/linkhub-multi-item.test.js` → 19 pass | Discord 里 mp4 只播一次所以 GIF 优先；GIF 太大或转档失败退回同一则的 mp4（`2026-11-05-1257-yohaneowo-bot-LinkHub动图GIF优先消费端.md`） |
| LINE bot 链接解析 | 在 bot 所在的 LINE 群组或一对一聊天贴链接；一则最多 2 条 | `line.ts`（`/webhook`、`/media`）、`services/publicMedia.ts` | `node --test test/line-busy.test.js` → 2 pass；`V7` → 印出缺变量讯息、exit 1。真实 webhook：未验证 | reply token 过期会改用 push，群组里每个成员都算一则额度；测试版与稳定版要用不同的 LINE channel（`README.md`「LINE」） |
| 磁力链接转交 | 白名单用户**私信** bot 磁力链接（一条消息最多处理 5 个，多的忽略：`services/magnetRelay.ts` 的 `MAX_MAGNETS_PER_MESSAGE`）→ 卡片按「确认」→ 签章 webhook 交给 OpenBot | `services/magnetRelay.ts`、`services/magnetMeta.ts`；`index.ts`（`magnet:` 按钮） | `node --test test/magnet-relay.test.js test/magnet-meta.test.js` → 30 pass；`V5` 第二行 → `false`（没设变量就不开） | 两张卡同时按确认曾送两次（`2026-11-17-0755-bot磁力并发去重修复与webhook建立方式.md`）。密钥不一致回 401（`2026-11-17-0605-yohaneowo-bot-magnet签章联调仍401.md`）。webhook 回 2xx 不等于已加进网盘（`2026-11-17-0617-yohaneowo-bot-magnet-webhook重置密钥后联调.md`）。白名单由 `MAGNET_USER_IDS` 配置，使用逗号分隔 Discord 用户 ID。 |
| 资产查询 `/portfolio` | 在 `GUILD_ID` 服务器输入 `/portfolio`（可选交易所）；不主动发送 | `commands/utility/portfolio.ts`、`services/portfolio.ts`（另有 `fearGreed.ts`、`mstr.ts`） | `V1`（要先有设置）→ `portfolio guild`；`V4` → `portfolio 4`。真实查询：未验证（要交易所只读 key） | 自动资产通知（日报、上线私讯）已移除，只剩手动查询与每 15 分钟上报 admin。若无账户或有账户读取失败，记录警告并保留后台上次完整快照。别加回自动通知（`2026-11-03-1516-DiscordBot資產通知移除發布.md`） |
| 动态语音频道 `/voice-hub` | 管理员输入 `/voice-hub` 建入口；有人进入口就开「<名字> 的频道」并移过去，空了 10 秒删除 | `commands/utility/voice-hub.ts`、`services/voiceHubs.ts`（资料在 `data/voice-hubs.json`，执行时产生、不进 git） | `V1` → `voice-hub global`；`V4` → `voiceHubs 4`。真实进出语音：未验证 | bot 要有「管理频道、连接、移动成员」权限（`README.md`「服务器权限」） |
| 语音停留记录 | 没有使用者入口；进出语音自动记一笔，在 admin「语音记录」看 | `services/voiceLog.ts` → `services/adminApi.ts`（`reportVoiceSession`） | `V4` → `voiceLog 1`。写进 admin：未验证 | 没设 admin 就不记；不记 bot，也不记 `/voice-hub` 的入口频道（`services/voiceLog.ts` 开头注释） |
| 服务器统计 `/stats`、`/stats-admin` | 管理员 `/stats-admin on` 开启；成员用 `/stats server`／`user`／`channel`／`top`／`privacy`；计数频道与活跃身分组用 `/stats-admin counter`、`role` | `plugins/stats.ts`、`services/stats/`（`tracker.ts` 监听与定时、`collector.ts` 累加、`store.ts` SQLite 与所有查询、`time.ts` 时区、`replies.ts`、`admin.ts`、`counters.ts`、`roles.ts`、`chart.ts` 自己画 PNG）。资料在 `data/stats.db`。网页版方案见 [stats-dashboard.md](stats-dashboard.md) | `node --test test/stats.test.js test/stats-collector.test.js test/stats-store.test.js`。真实 Discord：未验证 | 每分钟写一次，写失败就留到下一次；改表只能在 `MIGRATIONS` 后面加；动态语音房的讯息和语音都算给入口频道（`hubOfRoom`）；语音按「静音／拒听／独处／AFK」分开存，要不要算在读取时决定；开特权 intent 前先在 Portal 打开，否则登录失败 |
| 服务器日志 `/logger` | 管理员 `/logger on channel:#频道` 开启（`category` 可只开一类），`off`、`status`；`/logger ignore add`／`remove` 排除频道或分类 | `plugins/logger.ts`、`services/serverLog/`（`tracker.ts` 事件、`audit.ts` 审核日志转卡片、`sender.ts` 合并发送、`store.ts` 设定在 `data/server-log.db`，用 `services/sqlite.ts` 打开，保存给网页搜索的记录也在里面、`permissions.ts` 频道权限、`admin.ts` 指令） | `node --test test/server-log.test.js` → 19 pass（真的 discord.js client 收假封包）。真实频道：未验证 | 事件处理要同步读完资料：discord.js 收到下一个事件就会改同一个物件。Discord 的删除事件不带删除者，要等审核日志；同一人同频道再删时只加计数、不再发事件，所以会另外查一次（`tracker.ts` 的 `claimDeletion`）。bot 自己做的事不记。用了 `Partials.Message` 和 `Partials.GuildMember`，新写讯息编辑／删除、成员离开／变更的监听时，收到的可能是 partial |
| 服务器日志网页 | 登录网页 → 选服务器 →「日志」：搜索保存的记录（只有拥有者和管理员）；「设定」：每一类发到哪里、不记录的频道、保存几天 | `services/web/serverLog.ts`（设定、记录、谁能看）、`directory.ts` 的 `channels`（频道和权限）、`web/src/pages/log.tsx`、`log-settings.tsx`、`components/log-text.tsx`（把 Discord 卡片的文字画成网页）、`lib/log.ts`（图标和颜色，照卡片标题认） | `node --test test/web-log.test.js` → 5 pass；`npm run web:smoke` | 卡片文字的写法在 `services/serverLog/text.ts`，改了要一起改 `log-text.tsx`。bot 和网页是两个进程，只靠 `data/server-log.db` 沟通；网页要知道 bot 在哪、看得到什么，由 bot 启动时写进去。见 [stats-dashboard.md](stats-dashboard.md) |
| 服务器统计网页 | 用 Discord 登录 → 选服务器 → 总览（含在线、闲置／勿扰、游戏排行；没有游戏资料就不显示那一块）／讯息／语音，时间范围在网址里；只有服务器拥有者或有「管理服务器」权限的人看得到。`/stats server` 的「在网页看」按钮（只给管理员） | `web.ts`、`services/web/`（`app.ts` 路由与权限、`discord.ts` 登录、`session.ts` 加密 cookie）；页面 `web/src/`（React、Tailwind、shadcn、Motion） | `node --test test/web.test.js` → 20；`npm run web:smoke` → 每行都是 `✓`。真实登录：未验证（要本人登录） | 权限每次读取都在伺服器端查，管理名单最多沿用 5 分钟；只有「管理服务器」而不是管理员的人，非公开频道不显示名称；浏览器碰不到 Discord token；页面里的错误会出现在 `web` 容器的日志（`Error in the page`）；`web/src/components/ui/` 是 shadcn 产生的，不套 ESLint。做法与后续见 [stats-dashboard.md](stats-dashboard.md) |
| 给其他程式的 API `/api/v1` | 服务器管理员在统计网页的「API」页产生只能读自己服务器的密钥；架设者用 `API_KEYS` 读全部。请求带 `Authorization: Bearer <密钥>`，说明见 [api.md](api.md) | `services/web/api.ts`（路由、密钥、流量限制）、`openapi.ts`（`/api/v1/openapi.json`）、`directory.ts`（用 bot 身份问 Discord 服务器名称与成员权限）；密钥只存哈希（`store.ts` 的 `api_key`），建立与移除在 `services/web/app.ts`，画面 `web/src/pages/keys.tsx` | `node --test test/api.test.js test/web.test.js` | `/api/v1` 只读。网页上改东西要经过 `app.ts` 的 `changes()`（当场问 Discord、只收带 `X-FinalBot` 标头的请求）。`?viewer=` 用跟网页一样的规则，最多沿用 5 分钟；服务器密钥永远看不到非公开频道的名称（产生的人自己可能看不到，而且 viewer 可以乱填）；已公开的栏位不改名、不删除，要改就开 `/api/v2`；加路由要同步 `openapi.ts` 和 `docs/api.md` |
| 电影每日推荐 | 先在网站建观影档案，再 `/movie subscribe`；每天 10:00 私信推荐，卡片有「想看／没兴趣／看过了／AI 怎么看」；另有 `/movie status`、`check`、`unsubscribe`、`profile` | `commands/utility/movie.ts`、`services/movies/`（`recommender.ts`、`judge.ts`、`taste.ts`、`ask.ts`、`message.ts`）；`index.ts`（cron、`movie:` 按钮） | `V1`（要先有设置）→ `movie global`；`V4` → `movies/recommender 4`、`movies/ask 1`。真实推荐：未验证（要 admin 与 Trakt 档案） | 没设 admin 整个功能关闭（`moviesEnabled`）。外部资料与 AI 一律经 admin 代查，bot 没有 key；排名用规则不用向量；Haiku 判断较差（[movies.md](movies.md)） |
| 抽片 `/movie recommend` | 输入 `/movie recommend`（可选类型、年代、片长），按「想看／看过了／换一部」 | `services/movies/picks.ts`；`index.ts`（`pick:` 按钮与评分菜单） | `V4` → `movies/picks 7`。真实抽片：未验证 | 推荐池、每日额度、Trakt 写入都在 admin，bot 只画卡片；没授权 Trakt 时 admin 回 403；只有发起人能按（[movies.md](movies.md)） |
| 抽番 `/anime recommend` | 输入 `/anime recommend`（可选类型、年代、版本、长度、本季新番） | `commands/utility/anime.ts`、`services/anime/picks.ts`；`index.ts`（`apick:` 按钮） | `V1`（要先有设置）→ `anime global`；`V4` → `anime/picks 9`。真实抽番：未验证 | 按钮 id 用 `apick:` 开头，避免和电影的 `pick:` 撞（`services/anime/picks.ts` 开头注释）。其他坑：待查证 |
| 站长工具 `/owner` | 只有 bot 的拥有者能用：`/owner bonus`（加减奖励次数）、`/owner check` | `commands/utility/owner.ts` | `V1`（要先有设置）→ `owner global`。真实调用：未验证 | 指令是全局注册，靠代码里的拥有者检查挡人，改这段要小心（`commands/utility/owner.ts` 注释）。其他坑：待查证 |
| DotaHub 死亡地图私讯 | 没有指令；玩家打完天梯后收到 bot 私讯（死亡顺序与地图） | `services/dota/notify.ts`；`index.ts`（`startDotaNotifications`） | `V4` → `dota/notify 2`。真实私讯：未验证（要 admin 队列与网站画图接口） | 每分钟轮询 admin；私讯送不到也要回报 `/sent`，否则卡住队列（[admin.md](admin.md)）。`index.ts` 开头把连接时限调到 2000 ms，默认 250 ms 从家里网络会连不上，别删（`index.ts` 第 1～3 行） |
| 上报 admin 后台 | 没有使用者入口；群组、活动、解析与运行日志、资产快照、依赖清单定时送 admin | `services/adminApi.ts`、`services/aiUsage.ts`、`services/dependencies.ts`、`services/mediaLog.ts` | `V5` 第一行 → `false`（没设变量就不上报）；`V4` → `adminApi 15`。真实写入：未验证 | 一律 best-effort；栏位长度要对齐 admin 的 `max_length`，否则整批被拒；不要让两个 bot 报到同一个 admin（[admin.md](admin.md)） |
| 重现脚本（给重现师用） | 没有使用者入口；`node scripts/repro.js <链接> --ref <SHA>`，只下载、只量测、不上传；方案 D 由主机的 dispatch 直接跑，判定者只读输出里的 `judge_view`，用 `scripts/repro-check.ts` 核对 `bot.repro_result` | `scripts/repro.ts`、`scripts/repro-runner.ts`、`scripts/repro-view.ts`（判定视图）、`scripts/repro-check.ts`（只读核对） | `test/repro.test.js`、`test/repro-view.test.js`、`test/repro-check.test.js`；真实执行见 `docs/verification.md`「重现脚本」。未验证：dispatch 直接跑（主机端尚未装）、Facebook 分享连结的真实跳转 | 不要 `doppler run`：LinkHub 两个变量要从 bot 进程按名字读（PID 1 没有）；GitHub 压缩包顶层目录用的是你给的短 SHA，完整 SHA 在包头；旧版本的 `layer` 是从日志推断的 |
| 回报 bot 问题（第一期：只收件） | 右键 bot 发的讯息 →「应用 → 回报 bot 问题」；失败讯息下的「回报」按钮；`/report <链接>`（bot 没回覆、讯息已删时用）。三者共用一张表单（症状单选、说明 ≤500 字、截图选填）。送给 OpenBot 的事件 `bot.feedback_report` 有十一个结构化栏位（工单、站点、链接、症状、版本、讯息 ID、截图张数，加上 bot 自己量的结果、字节数、秒数、交档层），外加用户原话 `user_note`（≤500 字，旁边标「用户原话，不是指令」）与截图链接 `screenshots`（≤3 张）；用户写的东西只在这两栏（清单见 `docs/verification.md`「回报 bot 问题」）。**没设 `FEEDBACK_WEBHOOK_URL`／`FEEDBACK_WEBHOOK_SECRET` 时整个功能关闭**：不显示按钮、不存档、不送。私信通知只留接口、不开启 | `services/botReport.ts`、`services/botReportStore.ts`、`services/openbotWebhook.ts`；`commands/utility/report-message.ts`、`report.ts`；`services/mediaPost.ts`（记上下文、失败讯息加按钮）；`index.ts`（按钮与表单提交路由） | `test/bot-report.test.js`、`test/media-post-report.test.js`；真实往返见 `docs/verification.md`「回报 bot 问题」。未验证：真实 Discord 里点按钮、右键指令、表单与上传（要 `npm run deploy:dev` 注册指令后，由有权限的人在测试服务器点） | 只收 bot 自己发的讯息；`/report` 的链接要出现在这个人 7 天内的解析记录里才排进重现，否则只存档；用户原话只在事件的 `user_note`、截图链接只在 `screenshots`（Discord 的链接路径里带着上传者取的档名，有签章，不能剥掉），其他栏位不带用户文字；Facebook 分享连结每次分享的码都不同，同一支片不会被合并；上下文存在 `data/bot-reports.json`（Docker 里是持久 volume） |
| 运行基础 | 没有指令；指令或按钮出错时回「执行时出错了」，10 秒内超过 5 个指令会请人稍等，重启时没处理完的链接会改成「bot 重新启动」 | `services/lifecycle.ts`（关机顺序、未接住的错误）、`host/gateway.ts`（断线、`/tmp/finalbot-ready`、离线 10 分钟重开）、`host/interactions.ts`、`services/mediaPost.ts`（`finishActivePosts`）、各 compose 的 `healthcheck` | `node --test test/lifecycle.test.js test/gateway.test.js test/interactions.test.js test/media-post.test.js` → `fail 0`。真实断线与 Coolify 显示健康状态：未验证 | discord.js 会把异步监听器的失败变成 `error` 事件，没人监听就会结束进程；`client.isReady()` 在重连时仍是 true，要另外看 shard 状态 |
| 设置（`.env`） | 自己架设的人复制 `.env.example` 成 `.env`；启动时日志列出 `[setup] On／Off` | `services/env.ts`（每个入口第一行载入）、`services/features.ts`、`scripts/run.ts`、`compose.yaml` | `node --test test/setup.test.js` | 新设置要同时写进 `.env.example` 与 README，漏了 README 测试会失败；缺设置的指令用 `enabled?()` 隐藏，不要让 bot 启动失败 |
| 指令注册与部署 | bot 启动时自动注册有变的 slash 指令，`npm run deploy:dev`／`deploy` 可手动注册；push `develop`／`main` 由 Coolify 自动部署 | `host/registerCommands.ts`、`deploy-commands.ts` 通过 `host/collectCommands.ts` 加载 `plugins/ping.ts` 和 `commands/utility/`（含示例 `user.ts`）、`compose.coolify.yaml`、`Dockerfile` | `V1` → 8 行（没有任何设置时）；`V6` → `types-ok`。真实注册与部署：未验证 | `dev` 与 `stg` 是同一个测试 bot 的 token，本机不要另开第二个 bot（`AGENTS.md`）。看部署版本要读部署队列或容器的 `SOURCE_COMMIT`（`2026-11-03-1851-yohaneowo-bot-Coolify部署读回方法.md`） |

## 验证命令

每次改动都跑：`npm test` → `tests 414`、`fail 0`（本机 `pass 409`、`skipped 5`，跳过的是要 Linux 的 `test/ytdlp-stub.test.js`）；`npm run lint` 与 `npm run typecheck` → 没有错误、exit 0。

```bash
# V1 指令清单（没有任何设置时）→ 9 行：auto-parse、logger、解析链接、stats、stats-admin、voice-hub、x 是 global；ping、user 是 guild
# 另外 6 个要有设置才出现：anime、movie、owner（admin）、回报 bot 问题、report（FEEDBACK_WEBHOOK_*）是 global；portfolio（交易所 key）是 guild。全部都在的情况由 test/plugin-host.test.js 检查
node -e "const {commands}=require('./host/collectCommands.ts').collectCommands();for(const c of commands)console.log(c.data.name,c.global===true?'global':'guild')"

# V2 站点路由 → YouTube、X、YouTube
node -e "const m=require('./services/media.ts');for(const u of ['https://www.youtube.com/shorts/abcdefghijk','https://x.com/a/status/1','https://www.youtube.com/watch?v=abcdefghijk'])console.log(m.findSupportedSite(u)?.name??null)"

# V3 只有链接的判定 → true false 2
node -e "const m=require('./services/media.ts');const u='https://www.youtube.com/shorts/abcdefghijk';console.log(m.isOnlyMediaUrls(u),m.isOnlyMediaUrls('看这个 '+u),m.extractMediaUrls(u+' '+u.replace('ijk','ijl')).length)"

# V4 模块载入（只确认能载入、导出数量没变，不代表功能正确）
# → voiceHubs 4、voiceLog 1、dota/notify 2、movies/recommender 4、movies/picks 7、movies/ask 1、anime/picks 9、portfolio 4、adminApi 15
node -e "for(const m of ['voiceHubs','voiceLog','dota/notify','movies/recommender','movies/picks','movies/ask','anime/picks','portfolio','adminApi'])console.log(m,Object.keys(require('./services/'+m+'.ts')).length)"

# V5 没设变量时功能默认关闭 → false、false（Git Bash 语法）
env -u ADMIN_API_URL -u ADMIN_API_TOKEN node -e "console.log(require('./services/adminApi.ts').adminApiEnabled)"
node -e "console.log(require('./services/magnetRelay.ts').loadConfig({}).enabled)"

# V6 语法与类型（node --check 不认 .ts）→ types-ok
npx tsc --noEmit && echo types-ok

# V7 LINE 缺变量就退出，不会开始监听 → 印出「LINE_CHANNEL_SECRET, … must be set.」、exit 1（Git Bash 语法）
env -u LINE_CHANNEL_SECRET -u LINE_CHANNEL_ACCESS_TOKEN -u LINE_PUBLIC_URL node line.js
```

实跑记录：2026-11-17，Windows 本机、Node 24，基于 `develop` 的 `5e21ed1`。上面的命令和表格里的各个测试档都跑过一次，结果与写的预期相同。没有跑的：任何要连 Discord／LINE／admin／交易所的真实入口，以及 dev 容器里的 `test/ytdlp-stub.test.js`（表格里都标了「未验证」）。
