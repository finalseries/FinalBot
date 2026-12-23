// The web page of the server statistics (docs/stats-dashboard.md). Runs as its own process next to the
// Discord and LINE bots; it never connects to Discord as the bot, it only reads from the admin.
const crypto: typeof import('node:crypto') = require('node:crypto');
const path: typeof import('node:path') = require('node:path');
const { statsRequest }: import('./services/adminApi.ts').Api = require('./services/adminApi.ts');
const { installProcessHandlers, onShutdown }: import('./services/lifecycle.ts').Api = require('./services/lifecycle.ts');
const { createWebApp }: import('./services/web/app.ts').Api = require('./services/web/app.ts');
const { createDiscord }: import('./services/web/discord.ts').Api = require('./services/web/discord.ts');

installProcessHandlers();

const port = Number(process.env.WEB_PORT) || 8788;
// The address visitors use, e.g. https://bot.yohaneowo.com. Discord sends them back to <it>/auth/callback.
const publicUrl = (process.env.WEB_PUBLIC_URL ?? '').replace(/\/+$/, '');
const clientId = process.env.CLIENT_ID;
const clientSecret = process.env.DISCORD_CLIENT_SECRET;
const sessionSecret = process.env.WEB_SESSION_SECRET ?? '';
const loginReady = Boolean(publicUrl && clientId && clientSecret && sessionSecret.length >= 32);
if (!loginReady) console.warn('[web] Sign-in is off: WEB_PUBLIC_URL, CLIENT_ID, DISCORD_CLIENT_SECRET and WEB_SESSION_SECRET (32 characters or more) must be set.');

const app = createWebApp({
	discord: loginReady ? createDiscord({ clientId: clientId!, clientSecret: clientSecret!, redirectUri: `${publicUrl}/auth/callback` }) : null,
	statsRequest,
	secret: sessionSecret || crypto.randomBytes(32).toString('hex'),
	secure: publicUrl.startsWith('https://'),
	distDir: path.join(__dirname, 'web', 'dist'),
});
const server = app.listen(port, () => console.log(`[web] Listening on port ${port}.`));
onShutdown('disconnect', () => new Promise((resolve) => {
	server.close(resolve);
	server.closeIdleConnections();
}));
