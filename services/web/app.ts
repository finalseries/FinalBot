import type { Json } from '../types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
// Express ships no types, and one small server does not justify another package.
const express: Json = require('express');
const { LimitError, TOP_KINDS }: import('../stats/store.ts').Api = require('../stats/store.ts');
const { createCache }: import('./cache.ts').Api = require('./cache.ts');
const { createLimiter }: import('./limiter.ts').Api = require('./limiter.ts');
const { createSealer, readCookie }: import('./session.ts').Api = require('./session.ts');
const { SignedOut }: import('./discord.ts').Api = require('./discord.ts');
import type { DiscordUser, ManagedGuild } from './discord.ts';
import type { ServerLog } from './serverLog.ts';
import type { Store } from '../stats/store.ts';
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');

const log = createLogger('web');

// The web page's server: sign-in, who may see what, and the numbers. The page itself (web/) is plain
// files. The numbers come from the statistics' own file (services/stats/store.ts). All this ever writes there
// are a server's API keys. The server log's settings and entries are in serverLog.ts.

type Discord = ReturnType<import('./discord.ts').Api['createDiscord']>;
type Numbers = Pick<Store, 'addApiKey' | 'apiKeys' | 'removeApiKey' | 'enabledGuilds' | 'overview' | 'heatmap' | 'top' | 'timezoneName'>;

const SESSION = 'finalbot_session';
const LOGIN = 'finalbot_login';
const LOGIN_MS = 10 * 60 * 1000;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
// Somebody who lost their role in a server loses its page within this.
const GUILDS_MS = 5 * 60 * 1000;
const NUMBERS_MS = 30 * 1000;
const KEY_NAME_LENGTH = 40;
// Requests a minute: far more than the page makes for one person; and errors in the page, from everybody.
const PERSON_LIMIT = 300;
const ERRORS_LIMIT = 30;
const DAYS = [7, 14, 30, 90];

const SECURITY_HEADERS = {
	// Charts and animations set inline styles; scripts only ever come from this server.
	'Content-Security-Policy': 'default-src \'self\'; img-src \'self\' data: https://cdn.discordapp.com; style-src \'self\' \'unsafe-inline\'; base-uri \'none\'; form-action \'self\'; frame-ancestors \'none\'; object-src \'none\'',
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
	'Referrer-Policy': 'same-origin',
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
};

// Only a path on this site: never a way to send somebody elsewhere after signing in.
function safeNext(next: unknown) {
	return typeof next === 'string' && /^\/(?![/\\])[^\\\s]{0,200}$/.test(next) ? next : '/';
}

function createWebApp({ discord, store, secret, secure, distDir, sourceUrl, api: otherPrograms = null, serverLog = null }: {
	// null: sign-in is not set up; the page still opens and says so.
	discord: Discord | null;
	store: Numbers;
	secret: string;
	secure: boolean;
	distDir: string;
	// Where to find the code this server runs (AGPL-3.0, section 13).
	sourceUrl: string;
	// /api/v1 (api.ts); null: without a bot token it can't work, so it isn't there.
	api?: Json;
	// null: as above.
	serverLog?: ServerLog | null;
}) {
	const app = express();
	const sealer = createSealer(secret);
	const guildsOf = createCache<ManagedGuild[]>(GUILDS_MS);
	const numbers = createCache<Json>(NUMBERS_MS);
	const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/' };

	app.disable('x-powered-by');
	app.use((_request: Json, response: Json, next: () => void) => {
		response.set(SECURITY_HEADERS);
		if (secure) response.set('Strict-Transport-Security', 'max-age=31536000');
		next();
	});
	app.use(['/api', '/auth'], (_request: Json, response: Json, next: () => void) => {
		response.set('Cache-Control', 'no-store');
		next();
	});

	// Fails when the statistics can't be read, so Docker shows it.
	app.get('/healthz', (_request: Json, response: Json) => {
		store.enabledGuilds();
		response.send('ok');
	});

	if (otherPrograms) app.use('/api/v1', otherPrograms);

	app.get('/auth/login', (request: Json, response: Json) => {
		if (!discord) return response.redirect('/');
		const state = crypto.randomBytes(24).toString('base64url');
		const login = sealer.seal('login', { state, next: safeNext(request.query.next) }, Date.now() + LOGIN_MS);
		response.cookie(LOGIN, login, { ...cookie, maxAge: LOGIN_MS });
		return response.redirect(discord.authorizeUrl(state));
	});

	app.get('/auth/callback', async (request: Json, response: Json) => {
		if (!discord) return response.redirect('/');
		const login = sealer.open('login', readCookie(request.headers.cookie, LOGIN));
		response.clearCookie(LOGIN, cookie);
		const { code, state } = request.query;
		// Not the browser that started this sign-in (or it took too long).
		if (!login || typeof state !== 'string' || state !== login.state) return response.redirect('/?login=expired');
		if (typeof code !== 'string') return response.redirect('/?login=cancelled');
		try {
			const { token, expiresAt } = await discord.exchange(code);
			const user = await discord.user(token);
			const until = Math.min(expiresAt, Date.now() + SESSION_MS);
			response.cookie(SESSION, sealer.seal('session', { token, user }, until), { ...cookie, expires: new Date(until) });
			return response.redirect(login.next);
		}
		catch (error) {
			log.warn('Sign-in failed:', error.message);
			return response.redirect('/?login=failed');
		}
	});

	const sessionOf = (request: Json): { token: string; user: DiscordUser } | null => sealer.open('session', readCookie(request.headers.cookie, SESSION));

	app.post('/auth/logout', async (request: Json, response: Json) => {
		const session = sessionOf(request);
		response.clearCookie(SESSION, cookie);
		if (session && discord) await discord.revoke(session.token).catch((error: Error) => log.warn('Could not revoke a token:', error.message));
		response.json({ ok: true });
	});

	type Part = 'stats' | 'log';
	// The log's settings open wherever the bot is, so that it can be turned on here.
	const serversWith = (part: Part) => new Set(part === 'stats' ? store.enabledGuilds() : serverLog?.guilds() ?? []);

	// The servers this person manages and where there is something to see.
	async function visibleGuilds({ token, user }: { token: string; user: DiscordUser }) {
		// By sign-in, not by person: one that was revoked must not live on another's answer.
		const managed = await guildsOf(`${user.id}:${token}`, () => discord!.guilds(token));
		const [withStats, withLog] = [serversWith('stats'), serversWith('log')];
		return managed.map((guild) => ({ ...guild, stats: withStats.has(guild.id), log: withLog.has(guild.id) })).filter((guild) => guild.stats || guild.log);
	}

	const wait = createLimiter();
	const tooMany = (response: Json, seconds: number) => {
		response.set('Retry-After', String(seconds));
		return response.status(429).json({ error: 'tooManyRequests' });
	};
	app.use(['/api/me', '/api/guilds'], (request: Json, response: Json, next: () => void) => {
		const session = sessionOf(request);
		const seconds = session ? wait(session.user.id, PERSON_LIMIT) : 0;
		return seconds ? tooMany(response, seconds) : next();
	});

	// What went wrong in somebody's browser. One line each, whatever was sent.
	app.post('/api/client-errors', express.json({ limit: '8kb' }), (request: Json, response: Json) => {
		if (request.headers['x-finalbot'] !== '1') return response.status(403).json({ error: 'forbidden' });
		const seconds = wait('client errors', ERRORS_LIMIT);
		if (seconds) return tooMany(response, seconds);
		const { page: where, message, stack } = request.body ?? {};
		log.warn('Error in the page:', JSON.stringify({ page: where, message, stack }).slice(0, 2500));
		return response.status(204).end();
	});

	const page = { timezone: store.timezoneName, sourceUrl, apiReady: Boolean(otherPrograms), timeZone: serverLog?.timeZone ?? null };
	app.get('/api/me', async (request: Json, response: Json) => {
		const session = discord && sessionOf(request);
		if (!session) return response.json({ user: null, loginReady: Boolean(discord), guilds: [], ...page });
		const guilds = await visibleGuilds(session);
		return response.json({ user: session.user, loginReady: true, guilds: guilds.map(({ id, name, icon, stats, log: hasLog, seesAll: admin }) => ({ id, name, icon, stats, log: hasLog, admin })), ...page });
	});

	// Somebody else's server and one that doesn't exist look the same.
	const reads = async (request: Json, response: Json, read: (guild: ManagedGuild, days: number, user: DiscordUser) => Promise<Json>, part: Part = 'stats') => {
		const session = discord && sessionOf(request);
		if (!session) return response.status(401).json({ error: 'signedOut' });
		const guild = (await visibleGuilds(session)).find((one) => one.id === request.params.guild && one[part]);
		if (!guild) return response.status(404).json({ error: 'notFound' });
		const days = Number(request.query.days ?? 14);
		if (!DAYS.includes(days)) return response.status(400).json({ error: 'badRequest' });
		return response.json(await read(guild, days, session.user));
	};

	app.get('/api/guilds/:guild/overview', (request: Json, response: Json) =>
		reads(request, response, (guild, days) => numbers(`overview ${guild.id} ${days}`, async () => store.overview(guild.id, days))));
	app.get('/api/guilds/:guild/heatmap', (request: Json, response: Json) =>
		reads(request, response, (guild, days) => numbers(`heatmap ${guild.id} ${days}`, async () => store.heatmap(guild.id, days))));
	app.get('/api/guilds/:guild/top/:kind', (request: Json, response: Json) => {
		const { kind } = request.params;
		if (!TOP_KINDS.includes(kind)) return response.status(404).json({ error: 'notFound' });
		return reads(request, response, async (guild, days) => {
			const rows: Json[] = await numbers(`${kind} ${guild.id} ${days}`, async () => store.top(guild.id, kind, days, 50));
			if (guild.seesAll || !kind.endsWith('channels')) return rows;
			return rows.map((row) => (row.public ? row : { ...row, name: null }));
		});
	});

	// Changing something: asks Discord again right now, and only listens to this page. Another site can make a
	// browser send its cookie along, but not this header.
	const changes = async (request: Json, response: Json, change: (guild: ManagedGuild, user: DiscordUser) => Json, part: Part = 'stats') => {
		if (request.headers['x-finalbot'] !== '1') return response.status(403).json({ error: 'forbidden' });
		const session = discord && sessionOf(request);
		if (!session) return response.status(401).json({ error: 'signedOut' });
		const id = request.params.guild;
		const guild = serversWith(part).has(id) && (await discord!.guilds(session.token)).find((one) => one.id === id);
		if (!guild) return response.status(404).json({ error: 'notFound' });
		return change(guild, session.user);
	};

	// ── A server's keys for /api/v1 ──

	if (otherPrograms) {
		app.get('/api/guilds/:guild/keys', (request: Json, response: Json) => reads(request, response, async (guild) => store.apiKeys(guild.id)));

		app.post('/api/guilds/:guild/keys', express.json({ limit: '2kb' }), (request: Json, response: Json) => changes(request, response, ({ id: guildId }, user) => {
			const given = request.body?.name;
			const name = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim() : '';
			if (!name || name.length > KEY_NAME_LENGTH) return response.status(400).json({ error: 'badName' });
			const key = `fb_${crypto.randomBytes(32).toString('base64url')}`;
			try {
				if (!store.addApiKey(guildId, { key, name, createdBy: user.id })) return response.status(409).json({ error: 'nameTaken' });
			}
			catch (error) {
				if (error instanceof LimitError) return response.status(409).json({ error: 'tooMany' });
				throw error;
			}
			log.info(`${user.id} made an API key for ${guildId}.`);
			// The only time it is ever shown.
			return response.status(201).json({ key });
		}));

		// A key name can be "." or "..", which a browser removes from URL paths.
		app.delete(['/api/guilds/:guild/keys', '/api/guilds/:guild/keys/:name'], (request: Json, response: Json) => changes(request, response, ({ id: guildId }, user) => {
			const name = request.params.name ?? request.query.name;
			if (typeof name !== 'string' || !store.removeApiKey(guildId, name)) return response.status(404).json({ error: 'notFound' });
			log.info(`${user.id} removed an API key of ${guildId}.`);
			return response.json({ ok: true });
		}));
	}

	// ── The server log ──

	if (serverLog) {
		app.get('/api/guilds/:guild/log', (request: Json, response: Json) => reads(request, response, async (guild) => serverLog.entries(guild, request.query), 'log'));
		app.get('/api/guilds/:guild/log/settings', (request: Json, response: Json) => reads(request, response, (guild, _days, user) => serverLog.settings(guild, user.id), 'log'));
		app.get('/api/guilds/:guild/log/:entry/file', (request: Json, response: Json) => reads(request, response, async (guild) => serverLog.file(guild, request.params.entry), 'log'));
		app.patch('/api/guilds/:guild/log/settings', express.json({ limit: '2kb' }), (request: Json, response: Json) => changes(request, response, async (guild, user) => {
			await serverLog.change(guild, user, request.body);
			return response.json({ ok: true });
		}, 'log'));
	}

	app.use(['/api', '/auth'], (_request: Json, response: Json) => response.status(404).json({ error: 'notFound' }));

	// The build leaves a smaller .br and .gz beside each file (web/vite.config.ts).
	const assets = new Set(fs.existsSync(path.join(distDir, 'assets')) ? fs.readdirSync(path.join(distDir, 'assets')) : []);
	app.use('/assets', (request: Json, response: Json, next: () => void) => {
		const name = request.path.slice(1);
		response.vary('Accept-Encoding');
		const encoding = [['br', '.br'], ['gzip', '.gz']].find(([kind, ending]) => assets.has(name + ending) && request.acceptsEncodings(kind));
		if (encoding) {
			response.type(path.extname(name));
			response.set('Content-Encoding', encoding[0]);
			request.url = `/${name}${encoding[1]}`;
		}
		next();
	});
	app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y', index: false }));
	app.use('/assets', (_request: Json, response: Json) => response.status(404).end());
	app.use(express.static(distDir, { index: false }));
	// Every other address is a page of the app, which works out itself what to show.
	app.get('/{*page}', (_request: Json, response: Json) => {
		response.set('Cache-Control', 'no-cache');
		response.sendFile('index.html', { root: distDir });
	});

	app.use((error: Json, request: Json, response: Json, next: (error: Json) => void) => {
		if (response.headersSent) return next(error);
		if (error instanceof SignedOut) {
			response.clearCookie(SESSION, cookie);
			return response.status(401).json({ error: 'signedOut' });
		}
		if (error.name === 'Refused') return response.status(error.status).json({ error: error.message });
		// A malformed address, e.g. /api/guilds/%, or a body that isn't JSON or is too long.
		if (error instanceof URIError || (error.expose && error.status < 500)) return response.status(400).json({ error: 'badRequest' });
		log.warn(`${request.method} ${request.baseUrl}${request.route?.path ?? ''} failed:`, error.message);
		return response.status(502).json({ error: 'unavailable' });
	});

	return app;
}

const api = { createWebApp, safeNext };
module.exports = api;
export type Api = typeof api;
