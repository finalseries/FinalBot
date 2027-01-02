# Local development and runtime rules

For people and agents changing FinalBot. Checks and evidence are in [verification.md](verification.md), deployment is in [deployment.md](deployment.md).

## Commands

| Command | What it does |
|---|---|
| `npm run check` | Runs `lint`, `typecheck` and `test` in order. CI repeats them on Linux for PRs, pushes to `develop` or `main`, and tags. It also checks that the website and image start and that no secret got into the image. |
| `npm run dev` | Starts the Discord bot, and with the matching settings the LINE bot, a Cloudflare tunnel and XHS-Downloader. Uses Doppler `dev` when there is no `.env`. `npm run dev:dc` starts only the Discord bot. |
| `npm run dev:web` | Builds and serves the stats website at `http://localhost:8788`. Run `npm --prefix web ci` once first. |
| `npm --prefix web run dev` | Live-reloading pages at `http://localhost:5178`, in a second terminal next to `dev:web`. Log in through port 8788. |
| `npm run web:sample` | Serves the website with sample data at `http://localhost:8790`. Needs no token. |
| `npm run web:smoke` | Opens every page in local Chrome at desktop and phone width. `node scripts/web-smoke.ts <folder>` also saves screenshots. |
| `npm run deploy:dev` | Registers slash commands for the test bot by hand. Rarely needed, see below. |
| `npm run docker:dev` | Builds and pushes the `:dev` image to Docker Hub (`scripts/docker-publish.ts`). |

`npm run deploy` and `npm run docker:release` are the stable versions of the last two and affect production.

Doppler `dev` uses the same Discord token as `finalbot-dev` on Coolify. Before starting the bot locally with that token, ask the user to approve stopping `finalbot-dev`, and start it again when you finish. With your own bot token in `.env`, leave Coolify alone.

## Doppler

npm scripts go through `scripts/run.ts`, which uses `doppler run` only when there is no `.env`. On a new computer run `doppler login`, then `doppler setup` in this folder. In Git Bash, call it as `env -u PWD doppler …`: it reads the Unix-style `PWD` and then cannot find the login.

`config.json` holds only `clientId` and `guildId`.

## Runtime rules

- **Shutdown**: only `services/lifecycle.ts` handles SIGTERM and SIGINT and ends the bot's process. Register work that must finish first with `onShutdown('stop' | 'drain' | 'disconnect' | 'flush', fn)` instead of adding `process.on`. Everything has to finish within 9 seconds, because Docker kills the container after 10.
- **Logging**: use `createLogger('<module>')` from `services/logger.ts` (`debug`, `info`, `warn`, `error`) instead of `console`; ESLint checks it. Each entry point calls `installLogFormat()` first, which adds the time and the level and applies `LOG_LEVEL`. Link parsing logs through `services/mediaLog.ts`, whose line format `scripts/repro-view.ts` reads.
- **Interactions**: buttons, menus and commands share one listener in `host/interactions.ts`. It logs errors, answers the user, limits each person to 5 commands per 10 seconds, and says so when the bot is restarting. Feature code can simply `throw`.
- **Connection**: `host/gateway.ts` logs disconnects. While connected it touches `/tmp/finalbot-ready` every 30 seconds for the compose health check. After 10 minutes offline it ends the process so that Docker restarts it.
- **Command registration**: on startup, `host/registerCommands.ts` registers slash commands only when their definitions changed. It records them in `data/registered-commands.json`.
