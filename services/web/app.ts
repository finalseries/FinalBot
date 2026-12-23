import type { Json } from '../types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const path: typeof import('node:path') = require('node:path');
// Express ships no types, and one small server does not justify another package.
const express: Json = require('express');
const { createSealer, readCookie }: import('./session.ts').Api = require('./session.ts');
const { SignedOut }: import('./discord.ts').Api = require('./discord.ts');
import type { DiscordUser, ManagedGuild } from './discord.ts';
import type { Store, TopKind } from '../stats/store.ts';

// The web page's server: sign-in, who may see what, and the numbers. The page itself (web/) is plain
// files. The numbers come from the statistics' own file (services/stats/store.ts), which this only reads.

type Discord = ReturnType<import('./discord.ts').Api['createDiscord']>;
type Numbers = Pick<Store, 'enabledGuilds' | 'overview' | 'heatmap' | 'top' | 'timezoneName'>;

const SESSION = 'finalbot_session';
const LOGIN = 'finalbot_login';
const LOGIN_MS = 10 * 60 * 1000;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
// Somebody who lost their role in a server loses its page within this.
const GUILDS_MS = 5 * 60 * 1000;
const NUMBERS_MS = 30 * 1000;
const CACHE_LIMIT = 1000;
const DAYS = [7, 14, 30, 90];
const TOP_KINDS: TopKind[] = ['message_users', 'voice_users', 'message_channels', 'voice_channels', 'activities'];

const SECURITY_HEADERS = {
	// Charts and animations set inline styles; scripts only ever come from this server.
	'Content-Security-Policy': 'default-src \'self\'; img-src \'self\' data: https://cdn.discordapp.com; style-src \'self\' \'unsafe-inline\'; base-uri \'none\'; form-action \'self\'; frame-ancestors \'none\'; object-src \'none\'',
	'Referrer-Policy': 'same-origin',
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
};

// Remembers answers for a while; whoever asks for the same thing meanwhile shares the one request.
function createCache<T>(lifetimeMs: number) {
	const entries = new Map<string, { at: number; value: Promise<T> }>();
	return (key: string, load: () => Promise<T>): Promise<T> => {
		const found = entries.get(key);
		if (found && Date.now() - found.at < lifetimeMs) return found.value;
		if (entries.size >= CACHE_LIMIT) entries.clear();
		const value = load();
		const entry = { at: Date.now(), value };
		entries.set(key, entry);
		value.catch(() => {
			if (entries.get(key) === entry) entries.delete(key);
		});
		return value;
	};
}

// Only a path on this site: never a way to send somebody elsewhere after signing in.
function safeNext(next: unknown) {
	return typeof next === 'string' && /^\/(?![/\\])[^\\\s]{0,200}$/.test(next) ? next : '/';
}

function createWebApp({ discord, store, secret, secure, distDir, sourceUrl }: {
	// null: sign-in is not set up; the page still opens and says so.
	discord: Discord | null;
	store: Numbers;
	secret: string;
	secure: boolean;
	distDir: string;
	// Where to find the code this server runs (AGPL-3.0, section 13).
	sourceUrl: string;
}) {
	const app = express();
	const sealer = createSealer(secret);
	const guildsOf = createCache<ManagedGuild[]>(GUILDS_MS);
	const numbers = createCache<Json>(NUMBERS_MS);
	const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/' };

	app.disable('x-powered-by');
	app.use((_request: Json, response: Json, next: () => void) => {
		response.set(SECURITY_HEADERS);
		next();
	});
	app.use(['/api', '/auth'], (_request: Json, response: Json, next: () => void) => {
		response.set('Cache-Control', 'no-store');
		next();
	});

	app.get('/healthz', (_request: Json, response: Json) => response.send('ok'));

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
			console.warn('[web] Sign-in failed:', error.message);
			return response.redirect('/?login=failed');
		}
	});

	const sessionOf = (request: Json): { token: string; user: DiscordUser } | null => sealer.open('session', readCookie(request.headers.cookie, SESSION));

	app.post('/auth/logout', async (request: Json, response: Json) => {
		const session = sessionOf(request);
		response.clearCookie(SESSION, cookie);
		if (session && discord) await discord.revoke(session.token).catch((error: Error) => console.warn('[web] Could not revoke a token:', error.message));
		response.json({ ok: true });
	});

	// The servers this person manages that also turned statistics on.
	async function visibleGuilds({ token, user }: { token: string; user: DiscordUser }) {
		// By sign-in, not by person: one that was revoked must not live on another's answer.
		const managed = await guildsOf(`${user.id}:${token}`, () => discord!.guilds(token));
		const on = new Set(store.enabledGuilds());
		return managed.filter(({ id }) => on.has(id));
	}

	const page = { timezone: store.timezoneName, sourceUrl };
	app.get('/api/me', async (request: Json, response: Json) => {
		const session = discord && sessionOf(request);
		if (!session) return response.json({ user: null, loginReady: Boolean(discord), guilds: [], ...page });
		const guilds = await visibleGuilds(session);
		return response.json({ user: session.user, loginReady: true, guilds: guilds.map(({ id, name, icon }) => ({ id, name, icon })), ...page });
	});

	// Somebody else's server and one that doesn't exist look the same.
	const reads = async (request: Json, response: Json, read: (guild: ManagedGuild, days: number) => Promise<Json>) => {
		const session = discord && sessionOf(request);
		if (!session) return response.status(401).json({ error: 'signedOut' });
		const guild = (await visibleGuilds(session)).find(({ id }) => id === request.params.guild);
		if (!guild) return response.status(404).json({ error: 'notFound' });
		const days = Number(request.query.days ?? 14);
		if (!DAYS.includes(days)) return response.status(400).json({ error: 'badRequest' });
		return response.json(await read(guild, days));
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

	app.use(['/api', '/auth'], (_request: Json, response: Json) => response.status(404).json({ error: 'notFound' }));

	app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y', index: false }));
	app.use('/assets', (_request: Json, response: Json) => response.status(404).end());
	app.use(express.static(distDir, { index: false }));
	// Every other address is a page of the app, which works out itself what to show.
	app.get('/{*page}', (_request: Json, response: Json) => {
		response.set('Cache-Control', 'no-cache');
		response.sendFile('index.html', { root: distDir });
	});

	app.use((error: Json, _request: Json, response: Json, next: (error: Json) => void) => {
		if (response.headersSent) return next(error);
		if (error instanceof SignedOut) {
			response.clearCookie(SESSION, cookie);
			return response.status(401).json({ error: 'signedOut' });
		}
		// A malformed address, e.g. /api/guilds/%.
		if (error instanceof URIError) return response.status(400).json({ error: 'badRequest' });
		console.warn('[web] Request failed:', error.message);
		return response.status(502).json({ error: 'unavailable' });
	});

	return app;
}

const api = { createWebApp, safeNext };
module.exports = api;
export type Api = typeof api;
