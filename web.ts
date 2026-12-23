require('./services/env.ts');
// The web page of the server statistics (docs/stats-dashboard.md). Runs as its own process next to the
// Discord and LINE bots; it never connects to Discord as the bot, and only reads the statistics file the
// Discord bot writes (same DATA_DIR).
const path: typeof import('node:path') = require('node:path');
const { DATA_DIR, applicationId }: import('./services/env.ts').Api = require('./services/env.ts');
const { installProcessHandlers, onShutdown }: import('./services/lifecycle.ts').Api = require('./services/lifecycle.ts');
const { getStore }: import('./services/stats/store.ts').Api = require('./services/stats/store.ts');
const { createWebApp }: import('./services/web/app.ts').Api = require('./services/web/app.ts');
const { createDiscord }: import('./services/web/discord.ts').Api = require('./services/web/discord.ts');
const { sessionSecret }: import('./services/web/session.ts').Api = require('./services/web/session.ts');

const { homepage }: { homepage: string } = require('./package.json');

installProcessHandlers();

const port = Number(process.env.WEB_PORT) || 8788;
// The address visitors use, e.g. https://stats.example.com. Discord sends them back to <it>/auth/callback.
const publicUrl = (process.env.WEB_PUBLIC_URL ?? '').replace(/\/+$/, '');
const clientId = applicationId();
const clientSecret = process.env.DISCORD_CLIENT_SECRET;
const missing = Object.entries({ WEB_PUBLIC_URL: publicUrl, DISCORD_CLIENT_SECRET: clientSecret, 'CLIENT_ID (or TOKEN)': clientId })
	.filter(([, value]) => !value)
	.map(([name]) => name);
if (missing.length) console.warn(`[web] Nobody can sign in yet, not set: ${missing.join(', ')}.`);

const app = createWebApp({
	discord: missing.length ? null : createDiscord({ clientId: clientId!, clientSecret: clientSecret!, redirectUri: `${publicUrl}/auth/callback` }),
	store: getStore(),
	secret: sessionSecret(DATA_DIR),
	secure: publicUrl.startsWith('https://'),
	distDir: path.join(__dirname, 'web', 'dist'),
	// `homepage` is the project's own repository; whoever changes the code sets their own.
	sourceUrl: process.env.SOURCE_URL || homepage,
});
const server = app.listen(port, () => console.log(`[web] Listening on port ${port}.`));
onShutdown('disconnect', () => new Promise((resolve) => {
	server.close(resolve);
	server.closeIdleConnections();
}));
