# FinalBot 改名与回退

GitHub 仓库为 [finalseries/finalbot](https://github.com/finalseries/finalbot)。在测试环境验证后才切换稳定版。以下步骤用于维护窗口，合并到 `develop` 或 `main` 会触发对应的自动部署。

## 切换前

1. 记录两套环境各自的应用 UUID、版本、应用名、Compose 项目名、挂载源和目标、路由及配置名。不要导出环境变量或完整容器配置。
2. 确认没有运行中的重现任务，暂停接单。各环境分别备份并验证 `bot-data`，记录文件数、大小及校验结果。复制时确保没有写入。LINE 的媒体目录默认在容器临时目录，链接有效期 24 小时。重建前确认无需保留的媒体都已过期，仍需使用的文件要连同相对路径备份并在恢复流量前还原。另检查 XHS 的匿名卷，保留需要的内容。
3. 先让主机重现工具按测试应用 UUID 和服务标签选取唯一的测试容器，同时校验所属环境。过渡期只接受该 UUID 对应的新旧测试应用名，排除两种正式应用名。命中零个或多个时停止。准备好恢复旧工具和旧镜像。

## Doppler 与 Coolify

1. Doppler 项目由所有环境共用，只改名一次。先确认目标名可用，再对原项目执行 `doppler projects update yohaneowo-bot --name finalbot`。确认 `doppler projects get finalbot` 返回的新 ID，以及 `doppler configs -p finalbot` 中的 `dev`、`dev_personal`、`stg` 和 `prd`。在各本机目录重新执行 `doppler setup`，保留原先选择的配置。项目切换前不要运行新版 npm 启动和注册脚本。
2. Coolify 通过 `DOPPLER_TOKEN` 选择配置。不要覆盖项目名或配置名。改名后、重启前，在现有 Discord 和 LINE 容器内用原凭证执行 `doppler run --no-fallback -- node -e 'process.exit(process.env.DOPPLER_PROJECT === "finalbot" && process.env.DOPPLER_CONFIG === "stg" ? 0 : 1)'`，只检查退出码。先检查测试版，再把条件改为 `prd` 检查稳定版。任何一次失败都先停止切换，保留运行中的容器。
3. 在原 Coolify 应用上改名为 `finalbot-dev`，保留 UUID、分支、域名和 `/compose.coolify.yaml`。容器标签在重新部署后核对。保持 `portfolio-bot` 服务名以兼容重现工具，保持 `line-bot`、端口 8787、`SERVICE_FQDN_LINEBOT_8787` 和现有代理配置。不要重建应用或更换命名卷。等待队列空闲，部署审查通过的测试分支，每次只运行一个建置。
4. 核对部署 SHA、容器标签和实例数。确认 `/app/data` 仍挂载原来的 `<UUID>_bot-data`，状态可读取。检查 Discord 上线、对应 admin 的依赖与活动上报、LINE 域名根路径返回 `200 ok`、LINE webhook 验证通过。核实重现工具只选中唯一的测试容器，确认版本后再恢复接单。
5. 测试通过并获准发布后，在原稳定版应用改名为 `finalbot`，按同样步骤部署 `main` 并验证。确认主机工具仍只选中测试容器。admin 的依赖清单和 AI 费用仍沿用历史项目键，等后台能合并历史数据后再一起迁移。

## NAS 和独立 Compose

- 发布账号沿用 Docker Hub 的 `yohane0w0`。先核对 `yohane0w0/finalbot:dev` 或 `:latest` 的来源与摘要，再停旧服务。Coolify 直接从源码构建，不依赖这两个标签。
- 先记录旧容器的 `com.docker.compose.project`。即使改了目录名，仍用原项目名执行 `docker compose -p <原项目名> -f <旧文件> stop`，再用同一个 `-p` 和新文件执行 `create`。确认新服务 `finalbot` 挂载原卷后再执行 `start`。旧的 `portfolio-bot` 保持停止，禁止同时启动两个相同身份的 bot。测试与稳定版要使用各自原有的项目名。
- 同步修改依赖固定容器名的监控或脚本。NAS 保留 `line-bot:8787`、测试别名 `host.docker.internal` 和 admin 网络。切换本机开发脚本前，先停止旧的开发进程和相关辅助容器，避免占用端口或重复运行 tunnel。

## 回退

停下失败版本，恢复原应用名、原版本、原项目名和原卷。NAS 用原文件及原镜像启动，确保新服务已停止。不要执行 `down -v`、清理卷或用空目录覆盖原卷。若挂载异常，先找回原挂载，必要时在独立卷验证备份后再恢复。同步恢复主机工具并重复上面的检查。

若共享项目改名导致凭证失效，在原项目上执行 `doppler projects update finalbot --name yohaneowo-bot`，确认原配置和两套环境的访问均恢复，本机改回匹配的脚本和目录设置。若只有应用部署失败，先单独回退该应用，避免干扰已通过检查的另一套环境。
