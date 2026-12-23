import type { Json } from '../types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const express: Json = require('express');
const { VOICE }: import('../stats/collector.ts').Api = require('../stats/collector.ts');
const { TOP_KINDS }: import('../stats/store.ts').Api = require('../stats/store.ts');
const { describeApi }: import('./openapi.ts').Api = require('./openapi.ts');
const { createCache }: import('./cache.ts').Api = require('./cache.ts');
import type { Store, TopKind } from '../stats/store.ts';
import type { Directory, GuildInfo } from './directory.ts';

// /api/v1: the numbers for other programs (docs/api.md). It has a key instead of a sign-in and only reads.
// Two kinds of keys: whoever runs the bot sets API_KEYS, which open every server; whoever manages a server
// makes one with /stats-admin api-key, which opens that server. With ?viewer= a program lets the bot decide
// what that Discord user may see.

type Numbers = Pick<Store, 'apiKeyGuild' | 'enabledGuilds' | 'guildConfig' | 'overview' | 'heatmap' | 'top' | 'isPrivate' | 'isPublicChannel' | 'timezoneName' | 'timeZone'>;

const NUMBERS_MS = 30 * 1000;
const MAX_DAYS = 365;
const MAX_ROWS = 100;
const MIN_KEY_LENGTH = 32;
const MINUTE_MS = 60 * 1000;
// Requests a minute for each key.
const OPERATOR_LIMIT = 600;
const SERVER_LIMIT = 120;
const SNOWFLAKE = /^\d{15,25}$/;

// Answers with this status and { error: code }.
class ApiError extends Error {
	status: number;
	constructor(status: number, code: string) {
		super(code);
		this.status = status;
	}
}
const notFound = () => new ApiError(404, 'notFound');
const badRequest = () => new ApiError(400, 'badRequest');

const digest = (text: string) => crypto.createHash('sha256').update(text).digest();

// API_KEYS: one or more, separated by commas, so a new one can be added before the old one goes.
function readKeys(given = process.env.API_KEYS): string[] {
	const keys = (given ?? '').split(/[,\s]+/).filter(Boolean);
	const good = keys.filter((key) => key.length >= MIN_KEY_LENGTH);
	if (good.length < keys.length) console.warn(`[web] Ignoring ${keys.length - good.length} of API_KEYS: a key needs ${MIN_KEY_LENGTH} characters or more.`);
	return good;
}

function idFrom(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'string' || !SNOWFLAKE.test(value)) throw badRequest();
	return value;
}

function numberFrom(value: unknown, fallback: number, max: number): number {
	if (value === undefined) return fallback;
	const number = typeof value === 'string' && /^\d{1,4}$/.test(value) ? Number(value) : 0;
	if (number < 1 || number > max) throw badRequest();
	return number;
}

// Counts per key, starting over every minute.
function createLimiter(now: () => number) {
	let minute = 0;
	const used = new Map<string, number>();
	// Seconds until the next try, or 0.
	return (who: string, limit: number) => {
		const current = Math.floor(now() / MINUTE_MS);
		if (current !== minute) {
			minute = current;
			used.clear();
		}
		const count = (used.get(who) ?? 0) + 1;
		used.set(who, count);
		return count > limit ? Math.ceil(((minute + 1) * MINUTE_MS - now()) / 1000) : 0;
	};
}

function createApi({ keys, store, directory, dataDir, server = '', now = Date.now }: {
	keys: string[];
	store: Numbers;
	directory: Directory;
	dataDir: string;
	// The public address, for the description.
	server?: string;
	now?: () => number;
}) {
	const router = express.Router();
	const digests = keys.map(digest);
	const numbers = createCache<Json>(NUMBERS_MS);
	const wait = createLimiter(now);
	const description = describeApi({ topKinds: TOP_KINDS, server });

	router.get('/openapi.json', (_request: Json, response: Json) => response.json(description));

	router.use((request: Json, response: Json, next: () => void) => {
		const key = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? '';
		const given = digest(key);
		const operator = digests.some((one) => crypto.timingSafeEqual(one, given));
		// The one server this key opens; null: all of them.
		const only = operator || !key ? null : store.apiKeyGuild(key);
		if (!operator && !only) {
			response.set('WWW-Authenticate', 'Bearer');
			return response.status(401).json({ error: 'badKey' });
		}
		const seconds = wait(given.toString('hex'), operator ? OPERATOR_LIMIT : SERVER_LIMIT);
		if (seconds) {
			response.set('Retry-After', String(seconds));
			return response.status(429).json({ error: 'tooManyRequests' });
		}
		request.only = only;
		return next();
	});

	const guildsFor = (request: Json) => store.enabledGuilds().filter((id) => !request.only || id === request.only);

	// What the bot keeps in a file of its own; the bot writes it, this only looks.
	async function readData(name: string): Promise<Json> {
		try {
			return JSON.parse(await fs.promises.readFile(path.join(dataDir, name), 'utf8'));
		}
		catch (error) {
			if (error.code === 'ENOENT') return {};
			throw error;
		}
	}

	// The server, if statistics are on there and this viewer may see them. A server that is none of the
	// viewer's business and one that doesn't exist look the same.
	async function open(request: Json, id: string): Promise<{ guild: GuildInfo; seesAll: boolean } | null> {
		const viewer = idFrom(request.query.viewer);
		if (!guildsFor(request).includes(id)) return null;
		const [guild, access] = await Promise.all([directory.guild(id), viewer ? directory.access(id, viewer) : null]);
		if (!guild || (viewer && !access)) return null;
		// Whoever made a server's key may not see every channel themselves, and could name anybody as the viewer.
		return { guild, seesAll: !request.only && Boolean(access?.seesAll) };
	}

	async function opened(request: Json) {
		const id = idFrom(request.params.guild)!;
		const found = await open(request, id);
		if (!found) throw notFound();
		return { id, ...found };
	}

	const describe = (guild: GuildInfo) => ({ ...guild, since: new Date(store.guildConfig(guild.id)!.since).toISOString() });

	// ?user= and ?channel=. Somebody in privacy mode has no numbers of their own, and a channel that isn't
	// public is only there for a viewer who sees every channel.
	function scopeOf(request: Json, id: string, seesAll: boolean) {
		const userId = idFrom(request.query.user);
		const channelId = idFrom(request.query.channel);
		if (userId && store.isPrivate(userId)) throw new ApiError(404, 'privateUser');
		if (channelId && !seesAll && !store.isPublicChannel(id, channelId)) throw notFound();
		return { userId, channelId };
	}

	const daysOf = (request: Json) => numberFrom(request.query.days, 14, MAX_DAYS);

	router.get('/', (request: Json, response: Json) =>
		response.json({ version: 1, timeZone: store.timeZone, timezoneName: store.timezoneName, maxDays: MAX_DAYS, guilds: guildsFor(request).length }));

	router.get('/guilds', async (request: Json, response: Json) => {
		const found = await Promise.all(guildsFor(request).map((id) => open(request, id)));
		response.json(found.flatMap((one) => (one ? [describe(one.guild)] : [])));
	});

	router.get('/guilds/:guild', async (request: Json, response: Json) => {
		const { guild } = await opened(request);
		response.json(describe(guild));
	});

	router.get('/guilds/:guild/overview', async (request: Json, response: Json) => {
		const { id, seesAll } = await opened(request);
		const days = daysOf(request);
		const scope = scopeOf(request, id, seesAll);
		response.json(await numbers(`overview ${id} ${days} ${scope.userId} ${scope.channelId}`, async () => store.overview(id, days, scope)));
	});

	router.get('/guilds/:guild/heatmap', async (request: Json, response: Json) => {
		const { id } = await opened(request);
		const days = daysOf(request);
		response.json(await numbers(`heatmap ${id} ${days}`, async () => store.heatmap(id, days)));
	});

	router.get('/guilds/:guild/top/:kind', async (request: Json, response: Json) => {
		const kind: TopKind = request.params.kind;
		if (!TOP_KINDS.includes(kind)) throw notFound();
		const { id, seesAll } = await opened(request);
		const days = daysOf(request);
		const limit = numberFrom(request.query.limit, 10, MAX_ROWS);
		const scope = scopeOf(request, id, seesAll);
		// Games are counted for the whole server only.
		if (kind === 'activities' && (scope.userId || scope.channelId)) throw badRequest();
		const rows: Json[] = await numbers(`${kind} ${id} ${days} ${limit} ${scope.userId} ${scope.channelId}`, async () => store.top(id, kind, days, limit, scope));
		response.json(seesAll || !kind.endsWith('channels') ? rows : rows.map((row) => (row.public ? row : { ...row, name: null })));
	});

	// What was set with commands in this server.
	router.get('/guilds/:guild/settings', async (request: Json, response: Json) => {
		const { id } = await opened(request);
		const { ignoredChannels, voiceExclude, counters, roles } = store.guildConfig(id)!;
		const [autoParse, voice] = await Promise.all([readData('auto-parse-channels.json'), readData('voice-hubs.json')]);
		response.json({
			statistics: {
				ignoredChannels,
				voiceNotCounted: Object.entries(VOICE).filter(([, bit]) => voiceExclude & bit).map(([name]) => name),
				counters,
				roles,
			},
			autoParseChannels: Object.entries<Json>(autoParse.channels ?? {}).filter(([, one]) => one.guildId === id).map(([channelId]) => channelId),
			voiceHubs: Object.entries(voice.hubs ?? {}).filter(([, guildId]) => guildId === id).map(([channelId]) => channelId),
		});
	});

	// One person's own numbers in every server this key opens where they have any.
	router.get('/users/:user', async (request: Json, response: Json) => {
		const userId = idFrom(request.params.user)!;
		const days = daysOf(request);
		if (store.isPrivate(userId)) return response.json({ id: userId, private: true, guilds: [] });
		const found = await Promise.all(guildsFor(request).map(async (id) => {
			const { messages, voiceSeconds, previous, daily, ranks } = await numbers(`overview ${id} ${days} ${userId} ${undefined}`, async () => store.overview(id, days, { userId }));
			const guild = messages || voiceSeconds ? await directory.guild(id) : null;
			return guild ? [{ guild: describe(guild), messages, voiceSeconds, previous, daily, ranks }] : [];
		}));
		return response.json({ id: userId, private: false, guilds: found.flat() });
	});

	router.use(() => {
		throw notFound();
	});
	router.use((error: Json, _request: Json, response: Json, next: (error: Json) => void) => {
		if (!(error instanceof ApiError)) return next(error);
		return response.status(error.status).json({ error: error.message });
	});
	return router;
}

const api = { createApi, readKeys };
module.exports = api;
export type Api = typeof api;
