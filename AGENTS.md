# FinalBot

Discord bot (`index.ts`) and LINE bot (`line.ts`) on Node.js and discord.js 14, plus a stats website (`web.ts`, `services/web/`, `web/`). This is a public AGPL-3.0-only repo that other people self-host.

## Read before you edit

| File | Read it when |
|---|---|
| `docs/feature-map.md` | Changing any feature: entry points, code locations, checks, known traps. Update it when you add or move a feature. |
| `docs/verification.md` | Before handing over any change: required evidence, checks per area, hard limits. |
| `docs/development.md` | Running the bot or website locally, or touching shutdown, interactions, the gateway or command registration. |
| `docs/admin.md` | Touching `services/adminApi.ts`, AI calls, or anything that talks to the admin backend (`../yohaneowo-admin`). |
| `docs/movies.md` | Touching `services/movies/`. |
| `docs/deployment.md` | Deploying, or changing compose files or images. |

## Code

- Reply to the user in Chinese. Write code comments in English, in the style of the surrounding code.
- The source is TypeScript that Node (22.18+) runs directly by stripping types, as CommonJS:
  - Import with `const { a }: import('./x.ts').Api = require('./x.ts')`, including the `.ts`.
  - End a module with `const api = { … }; module.exports = api; export type Api = typeof api;`.
  - Use only erasable syntax: no enums, namespaces or constructor parameter properties.
  - Shared types live in `services/types.ts` and `services/movies/types.ts`. Type JSON from external services as `Json`.
  - Tests stay `.js`.
- `index.js`, `line.js`, `scripts/repro.js` and `scripts/repro-check.js` are launchers that containers and host tools call by name. Keep them, and keep logic out of them.
- ESLint decides style (tabs, `brace-style: stroustrup`) and wins over Prettier. Leave old files unformatted by Prettier.
- Every feature must work for someone who has only a bot token. Put new settings in `.env.example` and the README table, list the switch in `services/features.ts`, and when a setting is missing turn the feature off and hide its command with `enabled?()`. Keep the author's URLs, accounts and private backend out of the code.
- Keep personal information and secrets out of docs, comments and commit messages. Before copying third-party code or assets, confirm the license is compatible with AGPL-3.0 (MIT, BSD, ISC and Apache-2.0 are).
- Call APIs with `fetch` instead of adding an SDK. Avoid new packages.
- Link parsing falls back only in `services/sites/chain.ts`, never in a site's own code. The order, limits and the Facebook exception are in `docs/verification.md` (空影片自动重试契约).

## Checks

1. While working, check only what you changed: `npx eslint <files>`, `npm run typecheck`, `node --test test/<name>.test.js`. For `web/` or `services/web/`, also run `npm run web:smoke`.
2. Before pushing, run `npm run check` once (lint, types, tests).
3. Report the evidence that `docs/verification.md` asks for, and how to roll back.

Run long checks in the background and wait for the completion notice, then read the exit code and test summary. A wait that times out means no result yet: keep waiting on the same task instead of starting it again.

After a code change, remind the user to restart `npm run dev`.

## Git and releases

- Branch from `origin/develop`. You may commit and push work branches without asking. Before editing, run `git status`: uncommitted changes you did not make belong to another session, so leave them alone and out of your commits.
- Use the identity `74855079+yohaneowo@users.noreply.github.com` for every commit, rebase and cherry-pick. Before pushing, confirm author and committer with `git log origin/develop..HEAD --format="%h %ae %ce"`.
- Write commit summaries in Chinese and end them with `Co-Authored-By`.
- For tasks over 3 steps, keep the ignored `TASKS.md` in the worktree root up to date with finished steps, evidence and the next step.
- Open PRs against `develop` and follow the `babysit-pr` skill in its public-repo mode: one `review:*` label, naming a model from a different vendor than the one that wrote the change, and a local reviewer run after labelling and after every push. A green PR is not permission to merge.
- CI runs on Blacksmith with GitHub-hosted runners as backup. Never attach a self-hosted runner to this public repo.

`develop` is the test version and `main` is the stable version. Coolify deploys both on push, without waiting for CI, so check CI after a deploy.

**Ask the user first** for each of these. Approval covers that one time only:

- Merging into `develop`: needs explicit approval for the current branch, then use `ship-dev`.
- Merging or pushing to `main`, or deploying production: the user must have seen it on the test bot and said to merge, ship or release. Never merge `main` automatically. A release fast-forwards `main` to `develop`. The one standing exception, for reproduced bug fixes, is in `docs/verification.md` (硬性限制).
- Spending money, posting publicly, deleting files, or changing Cloudflare, DNS, production keys or quotas.

**Deploy gate**, also after approval: one build at a time, enough free memory, queue checked, outside 02:00–03:45. In production deploy one app at a time: admin, then site, then bot.

## Secrets and running bots

- Settings come from Doppler project `finalbot`: `dev` (local), `stg` (test bot on Coolify), `prd` (stable bot on Coolify). Self-hosters use `.env`.
- Never print a secret value. List names with `doppler secrets --only-names`, and only check whether a value is set.
- `dev` and `stg` share one Discord bot token. Run only one of them at a time, and never start a second instance with a token that is in use.
- Do not touch `prd`: no `npm start`, `npm run deploy`, `npm run line` or `npm run docker:release`.
- `data/` is ignored runtime data, kept in the `bot-data` volume in Docker.
