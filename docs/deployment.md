# 作者的部署

FinalBot 作者自己的测试版与稳定版怎么跑。**自己架设不需要看这页**，照 [README 的快速开始](../README.md#快速开始)就好。

设置放在 Doppler 的 `finalbot` 项目：稳定版用 `prd`，Coolify 测试版用 `stg`，本机测试用 `dev`。npm 脚本经过 `scripts/run.ts`：没有 `.env` 而且装了 Doppler 时，自动用对应的配置启动。新电脑先 `doppler login`，再在本目录 `doppler setup`。

TMDB、Trakt、Anthropic、Voyage 的 key 都不在 bot 这里：外部资料由 admin 代查（用量在「接口管理 → 第三方接口」），Claude 与 Voyage 由 admin 的 AI 转发接口调用（记在「AI管理 → AI调用日志」）。Voyage 免费帐号每分钟约 1 万 token，新订阅者第一次要生成整份观看记录，可能要十几分钟。

## 测试版（`develop` 分支）

测试 bot 现在跟稳定版一样跑在 Coolify 上：push `develop` 就会自动部署 `finalbot-dev`（Doppler `stg`，LINE webhook 在 `https://line-dev.yohaneowo.com/webhook`）。本机用下面的方式跑之前，要先在 Coolify 停掉 `finalbot-dev`，否则同一个 token 会有两个实例。

## 稳定版（`main` 分支）

Coolify 用 `compose.coolify.yaml` 从源码构建，稳定版应用名为 `finalbot`。Dockerfile 通过 `DOPPLER_TOKEN` 选择配置，不依赖本机的 Doppler 设置。

NAS 和独立 Compose 的 Docker Hub 发布目标为 `yohane0w0/finalbot`。先确认对应标签已发布再拉取。镜像包含 yt-dlp 和 ffmpeg。从旧版本升级请先看[改名与回退步骤](rename.md)。

同一个 Docker Hub 仓库用 tag 区分版本：

| tag | 内容 | 发布指令 | NAS 用的 compose |
|---|---|---|---|
| `latest` | `main`（稳定版） | `npm run docker:release`（在 `main` 分支执行） | `compose.nas.yaml` |
| `dev` | `develop`（测试版） | `npm run docker:dev`（在 `develop` 分支执行） | `compose.nas.dev.yaml` |

指令会用**当前工作目录的代码**来 build，所以执行前要先切到对应的分支。

NAS 上使用 `compose.nas.yaml`，它只拉镜像，不会构建。里面包含 Discord bot、LINE bot、cloudflared 和 XHS-Downloader 四个服务。同一个文件夹的 `.env` 只放两项：`DOPPLER_TOKEN`（Doppler `prd` 配置的 service token，容器启动时用它拿其余设置）和 `CLOUDFLARE_TUNNEL_TOKEN`（cloudflared 是官方镜像，读不到 Doppler）。拉取新镜像后重启容器即可；在 Doppler 改了值也要重启 bot 容器。

### NAS 上的测试版

`compose.nas.dev.yaml` 和正式版的服务相同，但使用 `:dev` 镜像，容器名称都加上 `-dev`，可以和正式版同时运行。

- 放在 NAS 上**另一个文件夹**，`.env` 填测试 bot 的设置（Doppler `dev` 配置的内容，`ADMIN_API_URL` 改成电脑的局域网地址），`CLOUDFLARE_TUNNEL_TOKEN` 用测试 tunnel 的 token。这个 compose 没设 `DOPPLER_TOKEN`，所以容器直接用 `.env`。
- 测试 tunnel 的路由（`line-dev.yohaneowo.com` → `host.docker.internal:8787`）不需要修改：compose 让 LINE bot 容器使用 `host.docker.internal` 这个别名，同一条路由在电脑和 NAS 上都能用。
- **测试版在 NAS 上运行前，先停掉 Coolify 测试版及电脑上的 `npm run dev`**，因为三者共用测试 bot 的 token。

slash 命令的定义有变时，bot 启动会自动注册；要手动注册稳定版：`npm run deploy`。

两个 bot 的容器都有健康检查：Discord bot 看是否连着 Discord，LINE bot 看网页服务有没有回应。Discord bot 离线满 10 分钟会自己结束，由 Docker 重开。
