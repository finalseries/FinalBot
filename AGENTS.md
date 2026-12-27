# FinalBot

个人用的 Discord bot（`index.ts`）和 LINE bot（`line.ts`），Node.js + discord.js 14。功能：资产查询（`/portfolio`，不主动发送）、链接解析（Discord 自动解析需在频道用 `/auto-parse on` 订阅；`services/media.ts` 与 `services/sites/`）、动态语音频道、语音停留记录、服务器统计（`/stats`，`services/stats/`，资料与设置在 bot 自己的 `data/stats.db`（`store.ts`，不经 admin），每个服务器要先 `/stats-admin on`；网页版是独立进程 `web.ts` + `services/web/`，读同一个档案，页面在 `web/`）、电影推荐（`services/movies/`）。用户说明在 `README.md`。

管理后台是另一个 repo：**yohaneowo-admin**（`../yohaneowo-admin`，FastAPI + Vue）。bot 把群组、日志、资产、语音记录、依赖清单上报给它，见下方「与 admin 对接」。

## 工作约定

- 用中文回复。代码注释用英文，风格跟周围一致。
- 超过 3 步的任务，在工作树根目录维护已忽略的 `TASKS.md`，随进度记录已完成的步骤、验证证据和下一步，方便中断后接续。
- 每次 commit、rebase、cherry-pick 都指定 noreply 身份 `74855079+yohaneowo@users.noreply.github.com`，推送前用 `git log origin/develop..HEAD --format="%h %ae %ce"` 核对作者和提交者邮箱。
- 这是**给别人用的开源 repo**（AGPL-3.0-only）。新功能要让只有一个 bot token 的人也能用：设置写进 `.env.example` 和 README 的环境变量表，没填就关闭功能、不注册指令（`enabled?()`），不要写死作者的网址、帐号或私人后台；开关状态列在 `services/features.ts`。文档、注释、commit 讯息不写个人资讯或金钥。复制第三方程式码或加入素材前，先确认它的授权与 AGPL-3.0 相容（MIT、BSD、ISC、Apache-2.0 可以）。
- 代码风格以 ESLint 为准（tab 缩进、`brace-style: stroustrup`），改完跑 `npx eslint .`。Prettier 跟 ESLint 冲突时听 ESLint。
- 源码是 TypeScript，Node 直接执行（只去掉类型，没有编译步骤，需 Node 22.18+），仍用 CommonJS：`const { a }: import('./x.ts').Api = require('./x.ts')`，路径要写 `.ts`；模块结尾 `const api = { … }; module.exports = api; export type Api = typeof api;`。不能用 enum、namespace、构造函数参数属性。共用类型在 `services/types.ts`、`services/movies/types.ts`；外部服务回传的 JSON 用 `Json`（= any）。改完跑 `npx tsc --noEmit`。`index.js`、`line.js`、`scripts/repro.js`、`scripts/repro-check.js` 只是启动入口（容器、NAS compose 和主机重现工具写死了这些命令），不要删、不要把逻辑写进去。测试仍是 `.js`。
- 以 `origin/develop` 为基底开工作分支。分支与推送权限以本节为准，验证步骤见 `docs/verification.md`。
- **合并权限**。只有主人对当前分支明确单次授权后，才可用 `ship-dev` 合入 `develop` 并上线 dev，禁止直接推送绕过授权。绝不自动合并 `main`。
- 用户用 SourceTree 管 git。做事分界（2026-11-17 起；2026-11-22 确认 Claude Code 与任何 agent 直接在 repo 里工作也适用）：可撤回的事先做完再报告；本地 commit、推送工作分支不用问。仍要先问用户：合并或上线到 `main` 与正式站（下一条的修复类常设例外除外）、git push 到 `main`、花钱、对外发文、删档、动 Cloudflare／DNS、改线上 key／额度；合进 `main` 要用户在 dev 看过并明说「合并／上线／发布」。完成要附验证证据，并写清怎么回退；仍要过部署闸门（一次一个建置、可用内存够、避开 02:00–03:45、看队列；正式站一次只部署一个 app：admin → site → bot）。commit 讯息用中文摘要，结尾加 `Co-Authored-By`。
- 分支：`develop` 是测试版（测试 bot），`main` 是稳定版。发布稳定版 = 把 `develop` 快进合并到 `main`；没有老板确认不要合并进 `main`。**常设例外（老板 2026-11-19）**：「反馈→重现→修复」流程里的 bot 修复，若 ① 已重现成功并留有证据（字节数、秒数、版本）、② 维护员_Tess 独立复核通过，可由发布负责人手动把 `develop` 快进合入 `main` 上线，不必再问老板，验证者和代理不得自行合并；上线前通知秘书或 King（通知不是批准），部署闸门照旧。不适用：新功能（含反馈收件功能本身）、还没重现的防护性修改（仍要老板逐次点头）、别的项目。
- `node_modules` 有一部分还被 git 追踪（历史遗留），**永远不要 stage `node_modules/.package-lock.json`**；也尽量不要装新套件，能用 `fetch` 直接调 API 就不加 SDK。
- 密钥在 Doppler（项目 `finalbot`：`dev` = 本机测试，`stg` = Coolify 测试版，`prd` = 稳定版；`dev` 和 `stg` 共用测试 bot，不要同时启动），作者这边不用 `.env` 文件（别人自己架设用 `.env`，由 `services/env.ts` 读取）；npm 脚本经过 `scripts/run.ts`：没有 `.env` 时才用 `doppler run`。不要印出值（`doppler secrets` 会印出，用 `--only-names`）。要确认某个变量有没有设，只看「有没有值」。新电脑先 `doppler login`，再在本目录 `doppler setup`。Git Bash 里执行 `doppler` 要加 `env -u PWD`（它会读 Unix 格式的 `PWD`，找不到登录状态）。`config.json` 只有 clientId / guildId。
- `data/`（动态语音、电影推荐、向量缓存）是 gitignore 的执行资料；Docker 里由 `bot-data` volume 保存。

## 验证

本机先按改动范围窄测。用 `npx prettier --check <变更文件>` 检查格式，只记录结果，不作门槛，不用 `--write` 重排旧档。用 `npx eslint <变更的 JS/TS 文件>` 检查代码，`npm run typecheck` 跑 `tsc --noEmit`，用 `node --test test/api.test.js` 等指定受影响的测试。改动 `web/` 或 `services/web/` 时加跑 `npm run web:smoke`。

改完要交证据（`npm run check` = ESLint + 类型检查 + 测试、按改动范围追加的检查、不碰 `prd`、不另开第二个 bot）：见 `docs/verification.md`。

本机检查在后台跑时，保留任务编号，用执行工具的完成通知或等待接口接回结果。收到通知就核对退出码和测试摘要，别先固定 `sleep` 再看日志。等待接口超时只表示还没拿到结果，继续等原任务，避免重复启动同一套检查。

## 公开库 PR 审查（`babysit-pr`）

`finalseries/FinalBot` 是公开库。CI 由 GitHub Actions 调度，三项检查默认使用 Blacksmith 托管执行器，GitHub 托管执行器作为备用（切换方法见 `docs/verification.md`），**禁止接入 MSI 或其他自架 Runner**。

1. 向 `develop` 开 PR，选与开发模型不同厂商的审查模型，只贴一个标签（`review:opus`、`review:neon`、`review:astra` 或 `review:hydrogen`）。贴标后及每次重推后，在本机 PowerShell 执行一次：

    ```powershell
    bun run "$env:USERPROFILE\Documents\ai-pr-reviewer\src\cli.ts" --repo finalseries/FinalBot --pr <编号>
    ```

2. 核对当前 head SHA 的审查留言和 `AI PR Review` 状态。修复有效问题并重审，直到 0 blocker 且绿灯，不设总轮数上限。同一问题连续两次退回且无进展、需要产品决策或审查流程报错时，立即停手并回报 PR、SHA、轮次和证据。
3. **禁止大上下文轮询**。只剩云端 CI 时，确认已触发就回报 PR 链接与当前状态并结束，交给协调者用 `watch-pr` 接手。绿灯不代表获准合并。

## 链接解析的退回与重试

`services/media.ts` 里每个站点的 fetcher 都包在 `withFallbackChain()`（`services/sites/chain.ts`）里：LinkHub → 站点自己的解析 →（YouTube、TikTok、B 站）遇到空影片档时用 yt-dlp 的另一组参数再试一次。**退回只能放在 `chain.ts`**，不要在站点代码里另加；次数、时限、熔断与冷却的规则见 `docs/verification.md` 的「空影片自动重试契约」。

## 常用指令

| 指令                                            | 用途                                                                                                                                                                                                                                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                 | 依次跑 `lint`、`typecheck`、`test`；push 前跑一次。GitHub Actions 在 PR、推送 develop 或 main、推送标签时会在 Linux 上重跑，并检查网页与镜像启动，注意别把密钥带进镜像；**Coolify 不等 CI**，部署后要看 CI 是不是绿的                                                                                   |
| `npm run dev`                                   | 用 Doppler `dev` 配置同时启动 Discord bot、LINE bot、XHS-Downloader 和 Cloudflare tunnel                                                                                                                                                                                         |
| `npm run dev:web`                               | 建置并在本机开统计网页（`http://localhost:8788`，Doppler `dev`）。改页面时另开一个终端跑 `npm --prefix web run dev`（`http://localhost:5178`，改了马上更新；登录仍从 8788 进）。`web/` 有自己的 `package.json`，第一次先 `npm --prefix web ci`；`npm run build:web` 包含类型检查 |
| `npm run deploy:dev` / `npm run deploy`         | 手动注册 slash 指令（测试 / 稳定）。bot 启动时会自动注册有变的定义，平常不用跑                                                                                                                                                                                                   |
| `npm run docker:dev` / `npm run docker:release` | 用 buildx 构建并推 `:dev` / `:latest` 到 Docker Hub（`scripts/docker-publish.ts`）                                                                                                                                                                                               |

改了程序要提醒用户重启 `npm run dev`（改了指令定义也一样，启动时会自动注册）。测试时不要用正在运行的 bot token 另开一个实例。

## 运行基础（错误、重启、断线）

- **关机**：只有 `services/lifecycle.ts` 可以处理 SIGTERM／SIGINT 和结束进程。需要在结束前做事就 `onShutdown('stop' | 'drain' | 'disconnect' | 'flush', fn)`，不要另外 `process.on`。整个过程最多 9 秒（Docker 10 秒后强制结束）。
- **互动**：按钮、菜单、指令都经过 `host/interactions.ts` 的一个监听器：出错会记录并回「执行时出错了」，每人 10 秒最多 5 个指令，重启中会说明。功能代码直接 `throw` 就好，不用自己再包一层回覆。
- **连线**：`host/gateway.ts` 记录断线与重连；连着时每 30 秒更新 `/tmp/finalbot-ready`（compose 的 healthcheck 看它），离线满 10 分钟就结束进程，由 Docker 重开。
- **指令注册**：bot 启动时，指令定义有变才自动注册（`host/registerCommands.ts`，纪录在 `data/registered-commands.json`）。

## 与 admin 对接

- bot 端全部集中在 `services/adminApi.ts`：`POST {ADMIN_API_URL}/api/v1/bot/internal/...`（依赖清单走 `/api/v1/project/internal/...`），请求头 `X-Bot-Token` = admin 的 `BOT_API_TOKEN`。
- 一律 best-effort：admin 挂了只记 warning，bot 照常运作。日志类（解析、运行、语音）进内存队列批量送，失败会重试；超出 `LOG_QUEUE_LIMIT` 丢最旧的。
- **AI 调用一律经过 `services/aiUsage.ts` 的 `callAi('messages' | 'embeddings', { feature, body, timeoutMs })`**：请求体原样交给 admin 的 AI 转发接口（`/api/v1/ai_usage/internal/ai/*`），admin 用自己保管的 Anthropic / Voyage key 调用，并直接写进「AI管理 → AI调用日志」（失败的也记，token 照样收费；Voyage 的 429 不收费、不记，由 bot 等待重试）。bot 没有 AI key。替某人做事的流程包在 `withAiCaller({ platform, id, name, avatarUrl, trigger }, …)` 里，费用就算在那个人身上；多人共用的调用（例如新片的向量）用 `SYSTEM_CALLER`。
- 栏位长度要跟 admin 的 Pydantic schema（`max_length`）一致，超长的在 bot 端先截断，否则整批被拒。`LOG_BATCH_SIZE` 对应 admin 的 `MAX_LOG_BATCH`。
- 环境分开：测试 bot（Doppler `dev`）→ 电脑上的测试版 admin；稳定 bot（NAS，`compose.nas.yaml`）→ NAS 上的 admin（网络 `yohaneowo-admin`，网址 `http://yohaneowo-admin-web`）。**不要让两个 bot 上报到同一个 admin**，群组同步会互相覆盖。

### 新增一种上报（两个 repo 都要改）

1. admin：在 `backend/app/plugin/module_bot/<名称>/` 加 model / schema / crud / service / controller（含 `...InternalRouter`），生成并套用迁移，菜单加进 `sql/sys_menu.json` 再跑 `seed_menu`，前端加 API 和页面。细节见 admin 的 `AGENTS.md`。
2. bot：在 `services/adminApi.ts` 加函数（日志类就加进 `LOG_PATHS` / `logQueues`），在功能代码里调用。
3. 两边一起测：开一个临时 admin 实例（别动用户正在跑的那个），确认资料真的写进数据库，测完删掉测试资料。

## 多个对话同时工作

用户可能同时开着好几个 Codex 对话（这个 repo、admin repo）。

- 需要对接的功能，在同一个对话里把两边一起改完（另一个 repo 用 `/add-dir` 加进来），不要分开在两个对话各做一半。
- 同一时间只让一个对话改同一个 repo。开始改之前先看 `git status`：有不是自己做的未提交改动，就是别的对话正在改，不要覆盖，也不要把它们混进自己的 commit。

## 电影推荐（`services/movies/`）的已知结论

- 口味资料（`taste.ts` 的 `loadTaste`）由 admin 的统计同步算好存着（最多一天前），bot 不再自己从 Trakt 算；新订阅第一次同步完成前推荐会先跳过。观影统计也由 admin 同步，没有独立 worker。
- 外部资料一律经 admin 代查：`tmdb.ts`、`trakt.ts`、`wikipedia.ts` 只把请求转给 admin 的 `/internal/movies/sources/*`（admin 持有 key、计用量与额度，见 admin「接口管理 → 第三方接口」）。新增 TMDB / Trakt 路径时，admin 的 `sources/*.py` 白名单也要加。

- 排名用规则（`taste.ts`）。Voyage 内容向量（`embeddings.ts`、`similar.ts`）用真实资料实测过，排名没有比规则准，所以只用来给 AI 找「最像的历史作品」。
- AI 默认 Sonnet（`judge.ts`）。Haiku 试过：会拿 TMDB 大众评分跟用户的个人平均分比较、漏挑重点影人，判断明显较差。
- 「预测你 X 分」是 AI 自己填的数字，没有校准过。
- 特殊版本（IMAX、4DX、ScreenX…）：IMAX、CJ 4DPLEX、IMDb 都挡程式，TMDB 也没有这类资料。所以 `wikipedia.ts` 用 TMDB 的 Wikidata 编号找到英文维基条目，挑出提到版本的句子，交给同一次 Sonnet 判断（只能根据句子，不准凭记忆：候选片多半比模型的训练资料新）。上映提醒时，如果句子变了，就用 Haiku 重新读一次（`extractFormats`）。Wikimedia 请求要排队、间隔，太快会被挡。
