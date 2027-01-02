const { DATA_DIR, applicationId }: import('./services/env.ts').Api = require('./services/env.ts');
const { createLogger, installLogFormat }: import('./services/logger.ts').Api = require('./services/logger.ts');
installLogFormat();
// The web page of the server statistics (docs/stats-dashboard.md). Runs as its own process next to the
// Discord and LINE bots; it never opens the bot's connection to Discord, and shares the files the Discord
// bot writes (same DATA_DIR). It also answers other programs (docs/api.md).
const path: typeof import('node:path') = require('node:path');
const { installProcessHandlers, onShutdown }: import('./services/lifecycle.ts').Api = require('./services/lifecycle.ts');
const { getStore }: import('./services/stats/store.ts').Api = require('./services/stats/store.ts');
const { createWebApp }: import('./services/web/app.ts').Api = require('./services/web/app.ts');
const { createApi, readKeys }: import('./services/web/api.ts').Api = require('./services/web/api.ts');
const { createDiscord }: import('./services/web/discord.ts').Api = require('./services/web/discord.ts');
const { sessionSecret }: import('./services/web/session.ts').Api = require('./services/web/session.ts');

const { homepage }: { homepage: string } = require('./package.json');

const log = createLogger('web');

installProcessHandlers();

const port = Number(process.env.WEB_PORT) || 8788;
// The address visitors use, e.g. https://stats.example.com. Discord sends them back to <it>/auth/callback.
const publicUrl = (process.env.WEB_PUBLIC_URL ?? '').replace(/\/+$/, '');
const clientId = applicationId();
const clientSecret = process.env.DISCORD_CLIENT_SECRET;
const missing = Object.entries({ WEB_PUBLIC_URL: publicUrl, DISCORD_CLIENT_SECRET: clientSecret, 'CLIENT_ID (or TOKEN)': clientId })
	.filter(([, value]) => !value)
	.map(([name]) => name);
if (missing.length) log.warn(`Nobody can sign in yet, not set: ${missing.join(', ')}.`);

function partsThatAskDiscord() {
	if (!process.env.TOKEN) {
		log.warn('The API and the server log stay off: they need TOKEN to ask Discord about servers.');
		return {};
	}
	const { REST }: typeof import('discord.js') = require('discord.js');
	const rest = new REST({ timeout: 10_000, retries: 1 }).setToken(process.env.TOKEN);
	const { getStore: getLogStore }: import('./services/serverLog/store.ts').Api = require('./services/serverLog/store.ts');
	const { createServerLog }: import('./services/web/serverLog.ts').Api = require('./services/web/serverLog.ts');
	const { createDirectory }: import('./services/web/directory.ts').Api = require('./services/web/directory.ts');
	const directory = createDirectory(rest);
	return {
		api: createApi({ keys: readKeys(), store: getStore(), directory, dataDir: DATA_DIR, server: publicUrl }),
		serverLog: createServerLog({ store: getLogStore(), directory, timeZone: getStore().timeZone }),
	};
}

const app = createWebApp({
	discord: missing.length ? null : createDiscord({ clientId: clientId!, clientSecret: clientSecret!, redirectUri: `${publicUrl}/auth/callback` }),
	store: getStore(),
	secret: sessionSecret(DATA_DIR),
	secure: publicUrl.startsWith('https://'),
	distDir: path.join(__dirname, 'web', 'dist'),
	// `homepage` is the project's own repository; whoever changes the code sets their own.
	sourceUrl: process.env.SOURCE_URL || homepage,
	...partsThatAskDiscord(),
});
const server = app.listen(port, () => log.info(`Listening on port ${port}.`));
onShutdown('disconnect', () => new Promise((resolve) => {
	server.close(resolve);
}));
