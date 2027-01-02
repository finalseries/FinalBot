# FinalBot

可以自己架设的 Discord 与 LINE 机器人：解析影片链接、动态语音频道、服务器统计（含网页版）。开源，采用 [AGPL-3.0](#授权) 授权。

最少只要一个 bot token 就能跑，其他功能填了设置才开启。介面文字目前只有中文。

## 快速开始

需要 [Docker](https://docs.docker.com/get-started/get-docker/)。

1. 到 [Discord Developer Portal](https://discord.com/developers/applications) 按 **New Application**，在 **Bot** 页按 **Reset Token** 复制 token。
2. 下载并填设置：

   ```bash
   git clone https://github.com/finalseries/finalbot.git
   cd finalbot
   cp .env.example .env    # 打开 .env，把 token 填进 TOKEN=
   docker compose up -d --build
   ```

3. 用[邀请链接](#邀请链接)把 bot 加进服务器。
4. 在服务器里试 `/x url:<影片链接>`，或用 `/stats-admin on` 开始统计。

`docker compose logs finalbot` 会列出哪些功能开着、没开的缺什么设置（带 `[setup]` 的几行）。

| 想要 | 怎么做 |
|---|---|
| 频道里贴链接就自动解析 | `MEDIA_AUTO_DOWNLOAD=true`，在 Portal 打开 Message Content Intent，再到频道用 `/auto-parse on` |
| 统计网页 | 设好[网页的两个变量](#统计网页)，`docker compose --profile web up -d --build` |
| 在自己的网站或程式里用统计 | 先开统计网页，再看 [API 说明](docs/api.md) |
| 小红书链接 | 设 `XHS_API_URL`，`docker compose --profile xhs up -d` |
| LINE bot | 见 [LINE](#line)，`docker compose --profile line up -d --build` |
| `/portfolio` | 填 `GUILD_ID` 和交易所的只读 API key |

- **改设置**：改完 `.env` 再跑一次 `docker compose up -d`（用了 `--profile` 的要一起带上）。
- **更新**：`git pull`，再跑一次 `docker compose up -d --build`。
- **备份**：资料都在 `bot-data` volume。先停掉再复制：`docker compose stop`，`docker compose cp finalbot:/app/data ./backup`，然后 `docker compose start`。
- **不用 Docker**：见[开发](#开发)，装好需要的东西后 `npm ci --omit=dev`、`npm start`。

**需要作者私人后台的功能**：电影推荐（`/movie`）、抽番（`/anime`）、DotaHub 通知、`/owner` 和运行日志上报，都要连到一个没有公开的后台（`ADMIN_API_URL`）。自己架设时这些指令不会出现，不影响其他功能。

## Discord 功能

- **资产查询**：汇总 Binance、Bybit、Pionex 的资产，附带恐惧贪婪指数和 MSTR mNAV，用 `/portfolio` 查询（不会主动发送）。
- **链接解析**：
  - 在已订阅的 Discord 频道贴链接，bot 会自动解析并上传内容。所有频道起初都关闭；有「管理频道」权限的人可用 `/auto-parse on` 开启、`off` 关闭、`list` 查看本服务器的订阅。讨论串和论坛帖子跟随父频道。私信不自动解析，要解析请用 `/x`。
  - 在任何地方（包括和朋友的私信）右键消息 →「应用 → 解析链接」，或输入 `/x url:<链接>`。
  - 自动解析或右键解析超过 5 秒时，bot 会在原消息上加 ⏳，处理结束后移除。没有添加反应的权限时仍会正常解析。`/x` 没有原消息，进度显示在命令回复里。
  - 同一频道、讨论串或私信里，正在处理的链接只会下载和发布一次。重复使用命令时，只有你会看到提示。处理结束后可以再贴。比对时会忽略追踪参数，也能识别同一 YouTube 影片的长短链接。

  | 网站 | 内容 | 方式 |
  |---|---|---|
  | TikTok | 影片（优先选上传上限内画质最高的 H.264，超过上限就压缩） | yt-dlp |
  | Facebook | 公开贴文的作者、内文和第一张图 | 链接预览资料，不需要登录 |
  | Instagram | 公开的 reel 和影片贴文下载影片；受限内容只显示封面、作者和内文 | 先用 yt-dlp，失败时改用链接预览资料 |
  | 小红书 | 影片笔记（720p，超过上限就压缩）；图文笔记回复"暂未开放" | [XHS-Downloader](https://github.com/JoeanAmier/XHS-Downloader) 的 API |
  | YouTube | 支持普通影片、Shorts 和 `youtu.be` 分享链接。需要时合并影像和声音，画质太低时只显示原链接 | LinkHub，失败时改用 yt-dlp（用 Node 作为 JS 执行环境） |
  | B站 | 影片（`bilibili.com/video/…` 与 `b23.tv` 短链；分 P 影片按链接的 `?p=`），超过上限就压缩 | LinkHub（Douyin_TikTok_Download_API v5，走 B 站的 WBI 新接口）；LinkHub 失败时改用 yt-dlp |
  | Threads | 文字、图片、影片、多图贴文（最多 10 个），引用贴文会显示被引用的影片和图片 | Threads 网页自己用的 GraphQL 接口，不需要登录 |
  | X（Twitter） | 文字、图片（原图）、影片（选上限内最高画质）、多媒体贴文（最多 4 个），引用贴文会显示被引用的媒体；敏感内容以 Spoiler 发送。也接受 fxtwitter / vxtwitter / fixupx 链接 | X 嵌入推文用的 syndication 接口，不需要登录；拿不到时改用 yt-dlp |

  Threads 没有 yt-dlp 解析器，bot 直接调用 Threads 网页使用的接口（做法参考 [vxThreads](https://github.com/everettsouthwick/vxThreads)）。接口需要的查询 ID 和参数会随着 Threads 更新而改变，所以 bot 会从 Threads 的网页脚本中自动读取（贴文页引用的脚本，加上路由定义接口列出的脚本——2026 年 10 月起查询只在后者里），缓存 12 小时，查询失败时重新读取。

  Discord 上传 YouTube 影片时，来源短边至少要有 360 像素。超过附件上限需要压缩时，沿用其他平台的 700 kbps 最低视频码率。低于任一门槛时只显示原 YouTube 链接。

  Facebook 的限制：拿不到影片文件（影片贴文只能显示封面），多图贴文只能拿到第一张，私人或仅好友可见的贴文会解析失败。

  Instagram 的限制：有年龄或受众限制的内容需要登录才能看，bot 不登录，所以只显示封面并标注"无法下载影片"。Instagram 对未登录的请求有频率限制，短时间内解析太多会被暂时挡住。

  小红书：App 分享出来的链接没有 `xsec_token`，网页版和 yt-dlp 都会被导到登录页。所以另外跑一个 XHS-Downloader 服务来取得笔记资料。它不需要登录，但没有 cookie 时影片只有 720p。Docker 用 `--profile xhs` 启动，开发时由 `npm run dev` 启动。

  动图（X 的 GIF、实况图）：经 LinkHub 解析时优先发 LinkHub 转好的循环 GIF（Discord 里 mp4 只播一次），体积以剩余上传额度为上限；GIF 太大或转档失败就改发同一则的 mp4。普通影片仍发 mp4。

  X 的限制：年龄限制和锁帐号的贴文，嵌入接口不会给资料，只能靠 yt-dlp 尝试下载影片，通常也会失败。

  支持的网站列在 `services/media.ts` 的 `SUPPORTED_SITES`，每个网站在 `services/sites/` 里有自己的处理函数。

- **动态语音频道**：管理员用 `/voice-hub` 建立一个限 1 人的入口语音频道（可用 `name:` 自定名称、`category:` 指定分类）。
  有人进入入口，bot 会在同一个分类开一个「<名字> 的频道」（不限人数，权限跟随分类）并把人移过去；这个频道没人后 10 秒自动删除。
  不需要入口时直接删除那个频道即可。入口和临时频道记在 `data/voice-hubs.json`，bot 重启后会继续管理，离线期间空掉的频道也会在启动后删除。

- **服务器统计**（每个服务器默认关闭，有「管理服务器」权限的人用 `/stats-admin on` 开启）：记录每个频道、每个人每小时的讯息数和语音时间，以及服务器的成员数、在线数。**只有数量，不存讯息内容**。资料存在 bot 自己的 `data/stats.db`（SQLite），不会送到别的地方。
  - `/stats server`、`user`、`channel`、`top`：总数、跟上一段时间比较、每日图表、排行，可选最近 1～365 天。非公开频道的名称不会出现在公开的排行里，它的统计只回给看得到那个频道的人。
  - `/stats privacy`：不想留下个人统计的人自己开，过去的资料也会并入服务器总数，无法还原。
  - `/stats-admin voice`、`ignore`：静音、拒听、独自一人、AFK 的语音时间要不要算（默认只排除 AFK），哪些频道不算；改了对过去的资料也生效。
  - `/stats-admin counter`：建立用频道名称显示数字的频道（成员、在线、语音中、讯息数、语音时数），每 10 分钟更新；删除频道就取消。
  - `/stats-admin role`：最近几天讯息或语音达标的人自动得到身分组，不再达标就收回（可设成不收回）。只收回 bot 自己发的；带管理权限的身分组不能用。每 30 分钟检查。
  - `/stats-admin off` 停止记录，`delete` 删除全部资料。
  - 网页版：用 Discord 登录后，有「管理服务器」权限的人可以看总览、讯息、语音（每日走势、热力图、成员、频道与游戏排行、在线人数）。[设好](#统计网页)后，`/stats server` 会给管理员一个「在网页看」的按钮。「API」页可以产生密钥，让自己的网站或程式读取这个服务器的统计，见 [API 说明](docs/api.md)。其他设置仍用指令改。
  - `/voice-hub` 开出来的临时频道算在入口频道头上。
- **服务器日志**（每个服务器默认关闭，有「管理服务器」权限的人用 `/logger on channel:#频道` 开启）：把服务器里发生的事发到指定的文字频道。可以用 `category` 只开一类，或让每一类发到不同频道。

  | 类别 | 记录什么 | 另外需要 |
  |---|---|---|
  | 讯息 | 删除、批量删除（原文放在附件）、编辑前后、置顶 | 原文和编辑：Message Content Intent；是谁删的、置顶：「查看审核日志」权限 |
  | 成员 | 加入、离开、改名；昵称和身分组变更、加入机器人 | 加入、离开、改名：Server Members Intent；其余：「查看审核日志」权限 |
  | 管理 | 封禁、解封、踢出、禁言、移动或中断语音、AutoMod，附操作者和理由 | 「查看审核日志」权限 |
  | 语音 | 进入、切换、离开语音频道；频道状态 | 频道状态：「查看审核日志」权限 |
  | 服务器 | 频道、讨论串、频道权限、身分组、邀请、Webhook、表情、活动、服务器设置等的变更 | 「查看审核日志」权限 |

  - 日志频道请设成只有管理员看得到：非公开频道里被删的讯息也会发到那里。
  - 网页版：[设好](#统计网页)后，有「管理服务器」权限的人可以在「日志」页选每一类发到哪个频道、排除频道，并看到缺什么权限；自己看不到的频道，只有管理员能重新记录。
  - 在网页搜索旧日志：设了 `WEB_PUBLIC_URL` 时，发出去的日志（包含被删讯息的原文）也会存在 `data/server-log.db`，默认保存 90 天。服务器拥有者和管理员可以在网页按类别、日期、成员或内容搜索，也可以改成 7 天、30 天、1 年、永久或不保存；其他人看不到。过期、关闭保存或 bot 离开服务器时就删除。没有设好网页就不保存。
  - `/logger ignore add` 不记录某个频道或分类的讯息和语音，底下的讨论串也一起排除。
  - `/logger status` 查看设定，也会列出目前缺什么权限或 intent；`/logger off` 停止记录。
  - bot 只记得启动之后看过的讯息（每个频道最近 200 则），更早的讯息被删时只知道频道和时间。机器人发的讯息、bot 自己做的事（例如动态语音频道）不记。
- **回报 bot 问题**（设了 `FEEDBACK_WEBHOOK_URL` 和 `FEEDBACK_WEBHOOK_SECRET` 才开启）：bot 发出的结果有问题时（空影片、发错片、解析失败、没回应），任何人都可以右键那条讯息 →「应用 → 回报 bot 问题」，或按失败讯息下的「回报」按钮，或用 `/report <链接>`，选症状、写几句话、选填截图。bot 回一个只有你看得到的编号，并把报告整理成固定格式（含你写的话与截图链接），经签章 webhook 交给 OpenBot。这一期只负责收件。
- **电影推荐**（需要作者的后台，自己架设时没有）：先到 [yohaneowo.com/connect/discord](https://yohaneowo.com/connect/discord) 用 Discord 登录（已经用 Google 登录着的会直接把 Discord 关联上去），再授权 Trakt 帐号、选观影地区建立观影档案；然后在 Discord 用 `/movie subscribe` 开启每日推荐。另外 `/movie recommend` 随时可以随机推荐一部你没看过的电影（可选类型、年代、最长片长），每天 3 部（含「换一部」）；按「想看」会加进你的 Trakt 想看列表，按「看过了」会检查你有没有评分，没有就请你当场打分并写进 Trakt。每天早上 10 点（台湾时间）：
  1. 之前以「即将上映」推荐过、现在上映了的电影，加进今天的提醒；
  2. 该地区正在上映、还没判断过的电影，用规则（类型兴趣、评分偏好、喜欢的导演与演员、口碑、热门度）排出最合适的几部；
  3. 新出现的即将上映电影也一样排名；
  4. 两类各取前 6 部交给 AI（默认 Claude Sonnet）判断要不要推荐、写理由。每部候选会附上你看过的作品里最像的 5 部（含剧集，用 Voyage 内容向量找出）和片中你评价很高的导演、主演。
  5. 当天的结果合成一则私信（Discord 新版排版），每部片一块：海报、理由、上映日期等资料一行；如果推荐重点是你喜欢的导演或演员，会附上照片和你给过他们作品的评分。

  卡片上会标出这部片做过的特殊版本（IMAX、IMAX 摄影机拍摄、杜比影院、4DX、ScreenX、3D 等）。资料来自英文维基百科提到版本的句子，由 AI 判断哪些是正式发行的版本，不凭 AI 的记忆；维基没写的片（中小型片、很多亚洲片）就不显示。显示的是「做过这些版本」，不代表你所在的地区一定有上映。

  「💬 AI 怎么看」按钮：回答卡片上没有的内容（可能踩雷的地方、需不需要先看前作、影评与观众评价，以及导演和主演其他作品你给过的分数）。资料来自 TMDB（系列、观众评论）和维基百科的「制作」「评价」段落，AI 不凭记忆回答、不剧透；只有按的人看得到，同一部片 24 小时内再按会显示同一个答案，每人每天最多 20 次（`MOVIE_ASK_PER_DAY`）。

  看过的电影不会再推荐，只有一个例外：**重映**。你评过高分（9 分以上，且比你的平均分高 0.5 分以上）的电影重新上映时，会用 🔁 卡片通知你，理由就是你当初的评分，不经过 AI，也不占每日额度。
  按「看过了」时，会到 Trakt 查你有没有评分；没有的话会吐槽一下，并附上 Trakt 的评分链接（只有你看得到）。

  已上映和即将上映的推荐各自每天最多 3 部（`MOVIE_MAX_PER_DAY`），上映提醒不算在内。每部电影只判断一次，结果记在 `data/movies.json`。
  每部片底下有「想看 / 没兴趣 / 看过了」按钮（还没上映的没有「看过了」），之后的判断会参考；按了「没兴趣」或「看过了」就不会再提醒。
  其他指令：`/movie status`（订阅设定与最近推荐）、`/movie check`（马上检查一次，10 分钟一次）、`/movie unsubscribe`（只停止推荐，网站上的档案和统计保留）。要改 Trakt 帐号或地区，到网站的观影页改。
  admin 没设 `ANTHROPIC_API_KEY` 时只用规则判断，理由会比较制式；没设 `VOYAGE_API_KEY` 时 AI 少了「最像的作品」这份参考（AI 都经 admin 转发，key 在 admin）。
  内容向量只用来找相似作品，不用在排名：用真实的观看记录实测过，向量排名没有比规则准，但它找出的相似作品（同系列、同导演、动画的剧集版）很准。

## Discord 设置

### Intent（Developer Portal → Bot → Privileged Gateway Intents）

| Intent | 特权 | 何时需要 | 用途 |
|---|---|---|---|
| Guilds | 否 | 一直需要 | slash 命令、频道 |
| Guild Voice States | 否 | 一直需要 | 知道谁在哪个语音频道（动态语音频道、服务器统计） |
| **Message Content Intent** | ✅ | `MEDIA_AUTO_DOWNLOAD=true`、磁力转交已开启，或 `LOGGER_CONTENT_INTENT=true` | 读取消息中的影片链接、磁力链接；服务器日志的讯息原文 |
| Direct Messages | 否 | `MEDIA_AUTO_DOWNLOAD=true` 或磁力转交已开启 | 接收私信的消息事件 |
| Guild Messages | 否 | 一直需要 | 服务器统计：数讯息，读不到内容；服务器日志：讯息被删 |
| Guild Moderation | 否 | 一直需要 | 服务器日志：审核日志里的新纪录 |
| **Server Members Intent** | ✅ | `STATS_MEMBERS_INTENT=true` 或 `LOGGER_MEMBERS_INTENT=true` | 服务器统计：加入与离开的人数；服务器日志：加入、离开、改名 |
| **Presence Intent** | ✅ | `STATS_PRESENCE_INTENT=true` | 服务器统计：闲置与勿扰人数、大家玩的游戏 |

`/x` 和「解析链接」不需要任何特权 intent，自动解析只处理已订阅的服务器频道；磁力私信转交独立启用。

> 只有带 ✅ 的特权 intent 需要在 Portal 手动打开，其他由代码自动申请。
> 代码申请了特权 intent 但 Portal 没打开时，bot 会以 `Used disallowed intents` 登录失败。
> 如果你有正式和测试两个 Application，**要分别打开**。

### 服务器权限（服务器设置 → 身份组 → bot 的身份组）

| 权限 | 用途 |
|---|---|
| 查看频道 | 读取频道 |
| 发送消息 | 影片回复 |
| 嵌入链接 | 资产查询的 Embed、服务器日志 |
| 附加文件 | 上传影片；服务器日志：批量删除的讯息原文 |
| 阅读消息历史 | 回复（reply）原消息 |
| 添加反应 | 可选：在耗时较长的解析期间显示 ⏳ |
| 管理消息 | 可选：自动解析成功后删除原链接消息；没有这个权限时只是不删除 |
| 管理频道 | 动态语音：建立入口和临时语音频道、删除空频道；服务器统计：建立和更新计数频道 |
| 连接 | 动态语音：把人移进频道时 bot 本身要能连接那个频道 |
| 移动成员 | 动态语音：把进入入口的人移到新频道 |
| 查看审核日志 | 可选：服务器日志的管理操作、服务器变更，以及是谁删了讯息 |
| 管理身份组 | 可选：服务器统计的活跃身分组；bot 的身份组要排在它们上面 |

权限在服务器里设置，不需要回 Developer Portal。bot 已经在服务器里的话，直接修改它的身份组即可。

### 邀请链接

把 `<CLIENT_ID>` 换成该 bot 的 Application ID：

```
https://discord.com/oauth2/authorize?client_id=<CLIENT_ID>&scope=bot+applications.commands&permissions=17951888
```

`17951888` 包含上表除了「管理身份组」以外的权限；要用活跃身分组的话用 `286387344`。不需要删除原链接的话，用 `17943696`（不含管理消息）。
bot 已经在服务器里的话，不用重新邀请，直接在它的身份组加上「管理频道」「连接」「移动成员」即可。

### 用户安装（在和朋友的私信里使用）

bot 无法读取两个用户之间的私信，所以那里只能由你主动触发，没办法自动解析。

1. 在 Developer Portal 打开 **Installation** 页面，在 Installation Contexts 勾选 **User Install**，并在 Default Install Settings 的 User Install 里加入 `applications.commands` scope。
2. 用 Installation 页面上的链接安装，选择「添加到我的应用」。
3. 在私信里右键含链接的消息，选择「应用 → 解析链接」，或输入 `/x`。回复双方都看得到。

> Developer Portal → Bot 里的 **Public Bot** 建议关闭。否则任何人都能安装这个 app，并用你的机器下载影片。

### 其他限制

- 在私信里用 `/x` 手动解析时会保留原消息。
- bot 上传文件的上限跟随服务器加成等级：未加成或私信为 10 MB，2 级 50 MB，3 级 100 MB。超过上限的影片会自动压缩。

## LINE

`line.ts` 是独立的进程，和 Discord bot 共用 `services/media.ts`。在 bot 所在的群组，或和 bot 的一对一聊天里贴链接，bot 会回复一则文字（作者、内文、链接）和影片或图片。

LINE 不支持上传文件，只能由 LINE 从网址下载。所以 `line.ts` 同时提供：

- `/webhook`：接收 LINE 推送的消息，会验证签名；
- `/media/<随机ID>/…`：对外提供下载好的影片和图片，24 小时后自动删除。

这两个都要有公开的 https 网址，也就是 `LINE_PUBLIC_URL`。

### 和 Discord 版的差别

- 不能编辑消息，所以没有处理进度。一对一聊天会显示 LINE 的"处理中"动画，群组里没有提示。
- 不能删除原链接消息，也不能在你和朋友的私聊里使用。要私下分享，就开一个只有你、朋友和 bot 的群组。
- 一则消息最多解析 2 个链接（一次回复最多 5 则消息）。
- 回复（reply）免费，但 reply token 很快就会失效。下载太慢错过时效时，会改用推送（push），push 要计入每月的消息额度，而且群组里**每个成员都算一则**。设置 `LINE_PUSH_FALLBACK=false` 可以关闭这个行为，错过时效就直接放弃。

### 设置步骤

1. 在 [LINE Official Account Manager](https://manager.line.biz) 建立官方帐号：
   - 在「设置 → Messaging API」启用 Messaging API；
   - 在「设置 → 帐号设置」允许加入群组；
   - 在「回应设置」关闭自动回应消息和加入好友的欢迎消息。
2. 在 [LINE Developers](https://developers.line.biz/console/) 打开这个 channel：
   - 在 Basic settings 复制 **Channel secret**；
   - 在 Messaging API 页面发行 **Channel access token**（long-lived）。
3. 准备一个转到 8787 端口的公开 https 网址，例如用 Cloudflare Tunnel 把 `line.example.com` 指到 `http://localhost:8787`，或用自己的反向代理。
4. 在 `.env` 设置 `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN` 和 `LINE_PUBLIC_URL`，执行 `docker compose --profile line up -d --build`。
5. 回到 LINE Developers 的 Messaging API 页面，Webhook URL 填 `<LINE_PUBLIC_URL>/webhook`，打开 **Use webhook**，按 **Verify** 应该会显示成功。
6. 把官方帐号加为好友，再邀请进群组。

### 本机测试

`npm run dev` 会同时启动 Discord bot、Cloudflare tunnel 和 LINE bot，并**自动把 LINE 的 Webhook URL 设好、验证通过**。需要先打开 Docker Desktop，因为 tunnel 是在 Docker 里跑的。

tunnel 有两种模式：

| 设置 | 公开网址 |
|---|---|
| 有 `CLOUDFLARE_TUNNEL_TOKEN` | 固定网址，就是 `LINE_PUBLIC_URL`。在 Cloudflare 建一个测试用的 tunnel，Public Hostname 指向 `http://host.docker.internal:8787` |
| 没有 | 临时网址 `https://xxxx.trycloudflare.com`，每次启动都不同，自动当作 `LINE_PUBLIC_URL` 使用 |

> 测试版和稳定版要用**不同的 LINE channel**（和 Discord 一样分成两个 bot）。dev 脚本会改写 channel 的 Webhook URL，共用同一个 channel 的话，正式环境会被导到你的电脑。

`npm run dev -- --line-only` 只启动 LINE 的部分；`npm run dev:dc` 只启动 Discord bot。

## 环境变量

写在 `.env`（从 [`.env.example`](.env.example) 复制），或直接设成环境变量；两边都有时以环境变量为准。没填的功能就不开，不会报错。

**不要把 `.env` 提交到 git 或贴给别人**：拿到 token 的人就能控制你的 bot。

| 变量 | 必填 | 说明 |
|---|---|---|
| `TOKEN` | ✅ | bot token |
| `CLIENT_ID` | | Application ID。不填就从 token 算出来 |
| `GUILD_ID` | | 你自己的服务器 ID。只给 `/portfolio`、`/ping`、`/user` 用：它们只注册到这个服务器，不填就没有 |
| `TIMEZONE` | | 统计里「一天」从几点算起，例如 `Europe/London`，默认 `Asia/Taipei`；运行日志的时间也用这个时区 |
| `LOG_LEVEL` | | 运行日志印出哪些：`debug`、`info`（默认）、`warn`、`error`，只印这一级和更重要的 |
| `MEDIA_AUTO_DOWNLOAD` | | Discord 自动解析总开关；设为 `true` 后还要在频道用 `/auto-parse on` 订阅，需要 Message Content Intent |
| `MAGNET_WEBHOOK_URL` / `MAGNET_WEBHOOK_SECRET` / `MAGNET_USER_IDS` | | 三个都设了才开启磁力链接转交，只在**私信**生效：`MAGNET_USER_IDS` 里的用户（Discord 用户 ID，逗号分隔）私信 bot 磁力链接时，bot 会查标题和大小，回一张带「确认／取消」按钮的卡片；按确认后才用签章 webhook 把链接交给 OpenBot（由 OpenBot 的助手加进 PikPak）。其他人、服务器里的磁力链接一律忽略。bot 本身不持有 PikPak 帐密，也不删原消息。同一个磁力 30 分钟内只转交一次，卡片 10 分钟没按就过期。需要 Message Content Intent |
| `FEEDBACK_WEBHOOK_URL` / `FEEDBACK_WEBHOOK_SECRET` | | 两个都设了才开启「回报 bot 问题」；网址是 OpenBot 接收回报的 webhook，密钥用来签章，格式与磁力转交相同 |
| `FEEDBACK_DEDUPE_MINUTES` / `FEEDBACK_MAX_PER_USER_PER_DAY` / `FEEDBACK_RECENT_PARSE_DAYS` | | 同一条链接＋症状＋bot 版本合并的时间窗（默认 `1440` 分钟）、每人 24 小时最多开几张新单（默认 `3`）、`/report` 的链接要在几天内的解析记录里（默认 `7`） |
| `FEEDBACK_MAX_SENT_PER_DAY` | | 全站 24 小时内最多送几张单去自动重现（默认 `10`）；超过的照样给编号，但只存档、不送 |
| `FEEDBACK_DELIVERY_PREFIX` | | 回报事件 delivery id 的环境前缀（只留小写字母与数字）：设 `prd` 就送 `feedback-prd-<编号>`；不设沿用 `feedback-<编号>`。接收端会把看过的 delivery id 当重复丢掉，而各环境编号都从 1 开始，所以共用同一个 webhook 的环境前缀要不同（正式设 `prd`，测试不设） |
| `MAGNET_META_LOOKUP` | | 默认开启：查标题时会把磁力的 infohash 发给公开的 torrent 快取（itorrents.org），取回 .torrent 并用 SHA-1 对照 infohash 才采用。设为 `false` 就不对外查询，卡片只显示链接自带的名称 |
| `BINANCE_API_KEY` / `BINANCE_SECRET` | | 只读 API key |
| `BYBIT_API_KEY` / `BYBIT_SECRET` | | 只读 API key |
| `PIONEX_API_KEY` / `PIONEX_SECRET` | | 只读 API key |
| `YTDLP_PATH` / `FFMPEG_PATH` | | 默认使用 PATH 里的 `yt-dlp` / `ffmpeg` |
| `LINE_CHANNEL_SECRET` | LINE ✅ | LINE channel secret，用来验证 webhook 签名 |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE ✅ | LINE channel access token（long-lived） |
| `LINE_PUBLIC_URL` | LINE ✅ | LINE 下载影片和图片用的公开网址，例如 `https://line.example.com` |
| `LINE_PORT` | | 默认 `8787`（Windows 会保留 3000 附近的端口） |
| `LINE_PUSH_FALLBACK` | | 默认开启；设为 `false` 时，reply 超时就放弃，不改用 push |
| `LINE_MEDIA_DIR` | | 存放对外文件的目录，默认在系统暂存目录下 |
| `XHS_API_URL` | | XHS-Downloader 的网址，用 `--profile xhs` 启动时填 `http://xhs-downloader:5556`；开发时不设的话，`npm run dev` 会自动启动一个 |
| `FFPROBE_PATH` | | 默认使用 PATH 里的 `ffprobe`，用来读取影片长度 |
| `CLOUDFLARE_TUNNEL_TOKEN` | | `npm run dev` 的固定 tunnel，见「本机测试」 |
| `LINKHUB_API_URL` / `LINKHUB_API_KEY` | | 作者的影片解析服务，没有公开。不设就直接用 bot 自己的解析 |
| `ADMIN_API_URL` / `ADMIN_API_TOKEN` | | 作者的私人后台，没有公开。不设就没有电影、动漫、DotaHub、`/owner` 和运行日志上报 |
| `STATS_MEMBERS_INTENT` / `STATS_PRESENCE_INTENT` | | 设为 `true` 才记录加入／离开人数、状态与游戏。要先在 Developer Portal 打开对应的特权 intent，否则 bot 登录失败 |
| `LOGGER_CONTENT_INTENT` / `LOGGER_MEMBERS_INTENT` | | 服务器日志（`/logger`）：设为 `true` 才记录讯息原文与编辑、成员加入／离开／改名。其他功能已经开了同一个 intent 时不用再设。要先在 Developer Portal 打开对应的特权 intent，否则 bot 登录失败 |
| `WEB_PUBLIC_URL` | 网页 ✅ | 统计网页的公开网址，例如 `https://bot.example.com`；本机是 `http://localhost:8788` |
| `DISCORD_CLIENT_SECRET` | 网页 ✅ | Developer Portal → OAuth2 的 Client Secret，网页登录用 |
| `WEB_SESSION_SECRET` | | 加密登录 cookie 的随机字串，至少 32 个字元。不填就自动产生一个存在 `DATA_DIR`；换掉就会让所有人重新登录 |
| `SOURCE_URL` | | 统计网页下方「原始码」的链接，默认是本项目。改过程式码的话要换成你的 repo，见[授权](#授权) |
| `API_KEYS` | | 给架设者自己的网站或程式用的 API 密钥，可以读取全部服务器的统计。每个至少 32 个字元，多个用逗号分隔。服务器管理员在统计网页的「API」页产生自己的密钥，不用设这个。见 [API 说明](docs/api.md) |
| `WEB_PORT` | | 网页监听的端口，默认 `8788` |
| `DOTA_SITE_URL` | | 仅用于 DotaHub 通知的死亡地图和比赛链接，例如 `https://dotahub.yohaneowo.com`。未设置或只含空白时沿用 `SITE_URL`（默认 `https://yohaneowo.com`） |
| `MOVIE_AI_MODEL` | | 默认 `claude-sonnet-5-5`；想省钱可以改成 `claude-haiku-4-5-20251001`（判断较不稳定） |
| `MOVIE_EMBEDDING_MODEL` | | 默认 `voyage-3.5` |
| `MOVIE_CRON` / `MOVIE_TIMEZONE` | | 每天检查的时间，默认 `0 10 * * *`、`Asia/Taipei` |
| `MOVIE_MAX_PER_DAY` | | 已上映与即将上映各自每天最多推荐几部，默认 `3` |
| `MOVIE_LANGUAGE` | | TMDB 片名与简介的语言，默认 `zh-TW` |
| `DATA_DIR` | | 存放需要保留的资料（统计、动态语音频道、自动解析订阅），默认是项目下的 `data/`。Docker 里是 `/app/data`，由 compose 的 `bot-data` volume 保存 |

`DOTA_SITE_URL` 和 `MOVIE_` 开头的变量只有接上作者后台时才有用。

### 统计网页

1. 在 Developer Portal 的 **OAuth2** 页复制 **Client Secret**，填进 `DISCORD_CLIENT_SECRET`。
2. 填 `WEB_PUBLIC_URL`。只在自己电脑看就填 `http://localhost:8788`；要给别的管理员看，填公开的 https 网址，并用反向代理或 tunnel 转到 8788 端口。
3. 同一个 OAuth2 页的 **Redirects** 加上 `<WEB_PUBLIC_URL>/auth/callback`。
4. `docker compose --profile web up -d --build`，打开网址，用 Discord 登录。

只有服务器拥有者，和有「管理员」或「管理服务器」权限的人看得到那个服务器的统计。

## 开发

需要 Node 22.18+、ffmpeg，以及带 curl-cffi 的 yt-dlp（TikTok 需要模拟浏览器，否则会被拦截）：

```bash
pip install -U "yt-dlp[default,curl-cffi]"
npm ci
cp .env.example .env   # 建议另外建一个测试用的 Application
npm run dev:dc         # 只启动 Discord bot
npm run check          # ESLint、类型检查、测试
```

- `npm run dev` 另外启动 LINE bot、tunnel 和 XHS-Downloader（要开着 Docker）。
- 统计网页：第一次先 `npm --prefix web ci`，再 `npm run dev:web`。只想看画面用 `npm run web:sample`（假资料，不需要 token，`http://localhost:8790`）；改完跑 `npm run web:smoke`，它会用本机的 Chrome 打开每一页检查。
- slash 命令的定义有变时，bot 启动会自动注册；`npm run deploy` 可以手动注册。本地定义未变时，启动会读取 Discord 的全局和已配置服务器的指令版本，以便识别其他机器上的手动注册。版本核对失败时保留现状，等下次启动重试。
- 同一个 token 不要同时跑两个 bot。
- 程序怎么分布见[功能地图](docs/feature-map.md)，改完怎么验证见[验证说明](docs/verification.md)，作者自己的部署见 [docs/deployment.md](docs/deployment.md)。

## 授权

Copyright (c) 2026 yohaneowo。开源，采用 [GNU AGPL v3.0](LICENSE)（`SPDX-License-Identifier: AGPL-3.0-only`）。以下是重点，正式内容以授权条款为准：

- 可以自由使用、修改、散布，商用也可以。
- 照原样架设，不需要额外做什么。
- **改过程式码再给别人用**（包括只是让别人用你架设的 bot 或网页），要让那些使用者拿得到你改过的完整原始码，同样采用 AGPL-3.0。把 `SOURCE_URL` 设成你的 repo，统计网页下方的「原始码」就会指过去；Discord 和 LINE 那边可以把链接写在 bot 的介绍里。
- `.env` 里的设置和 token 不是原始码，不用公开。

2026-12-24 以前的版本采用 PolyForm Noncommercial 1.0.0；从这一版起改为 AGPL-3.0。

bot 调用的外部程式与服务（yt-dlp、ffmpeg、XHS-Downloader、Discord / LINE 平台等）各有自己的授权与使用条款，不在本 repo 的授权范围内；Docker 镜像里附带的 yt-dlp、ffmpeg 依它们各自的授权散布。想贡献见 [CONTRIBUTING.md](CONTRIBUTING.md)。
