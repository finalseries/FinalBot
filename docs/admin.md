# Talking to yohaneowo-admin

The admin backend is a separate repo, `../yohaneowo-admin` (FastAPI and Vue). The bot reports groups, logs, assets, voice sessions and its dependency list to it, and gets AI and movie data through it. It is optional: without `ADMIN_API_URL` and `ADMIN_API_TOKEN`, everything here is off.

## Rules

- All requests go through `services/adminApi.ts`. They use `POST {ADMIN_API_URL}/api/v1/bot/internal/...`, or `/api/v1/project/internal/...` for the dependency list. The `X-Bot-Token` header carries `ADMIN_API_TOKEN`, which must equal the admin's `BOT_API_TOKEN`.
- Reporting is best-effort. When the admin is down the bot logs a warning and carries on. Parse, runtime and voice logs wait in memory and are sent in batches with retries. Past `LOG_QUEUE_LIMIT` the oldest are dropped.
- Keep field lengths in line with `max_length` in the admin's Pydantic schemas, and truncate in the bot. One field that is too long gets the whole batch rejected. `LOG_BATCH_SIZE` matches the admin's `MAX_LOG_BATCH`.
- Two bots must never report to the same admin, because their group syncs overwrite each other.

| Bot | Doppler config | Admin it reports to |
|---|---|---|
| Local `npm run dev` | `dev` | The test admin on the same computer |
| `finalbot-dev` on Coolify | `stg` | The admin's dev deployment |
| `finalbot` on Coolify (stable) | `prd` | The production admin, `http://yohaneowo-admin-web` on the shared `coolify` network |

## AI calls

The bot has no AI keys. Every call goes through `callAi('messages' | 'embeddings', { feature, body, timeoutMs })` in `services/aiUsage.ts`. The admin forwards the body unchanged to Anthropic or Voyage with its own key and writes the AI usage log, including failed calls.

- Wrap work done for one person in `withAiCaller({ platform, id, name, avatarUrl, trigger }, …)`, so the cost is recorded under that person.
- Use `SYSTEM_CALLER` for shared work, such as vectors for new movies.
- A 429 from Voyage is neither billed nor logged. The bot waits and retries.

## DotaHub death map messages

`services/dota/notify.ts` polls `/internal/dota/notifications` every minute and sends each player the death order of their ranked match, with an image drawn by the website's `/api/dotahub/deathmap`. Report `/sent` both when the message arrives and when the user's DMs are closed. Otherwise the queue gets stuck.

## Adding a new kind of report

Change both repos in the same session. Do not leave half of it to another one.

1. **Admin**: add the model, schema, crud, service and controller (with its `...InternalRouter`) in `backend/app/plugin/module_bot/<name>/`. Generate and apply the migration. Add the menu to `backend/sql/sys_menu.json` and run `seed_menu`. Add the frontend API and page. Details are in the admin's `CLAUDE.md`.
2. **Bot**: add a function in `services/adminApi.ts`, and for logs an entry in `LOG_PATHS` and `logQueues`. Call it from the feature.
3. **Test both together** against a temporary admin instance, not the one the user is running. Confirm the rows reach the database, then delete the test data.
