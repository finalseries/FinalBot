import type { Json } from '../types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const { DatabaseSync }: typeof import('node:sqlite') = require('node:sqlite');
const { DATA_DIR }: import('../env.ts').Api = require('../env.ts');
const { VOICE }: import('./collector.ts').Api = require('./collector.ts');
const { createCalendar, hourOf }: import('./time.ts').Api = require('./time.ts');
import type { Batch } from './collector.ts';

// Where the statistics live: one SQLite file, data/stats.db, written by the bot and read by the bot and
// the web page (web.ts). Counts only: no text, no message ids. What a server ignores (channels, muted or
// AFK voice time) is left out when reading, so changing it applies to the past too.

// Whoever turned on /stats privacy: their numbers stay in the server's totals under this id.
const PRIVATE_USER = '0';
const MAX_COUNTERS = 10;
const MAX_ROLES = 10;
const MAX_API_KEYS = 5;
const DAY_HOURS = 24;

// Applied in order, each once; the file remembers how many it has had (user_version). Only ever add to
// the end. Hours are counted since 1970, ids are text (too long for a number).
const MIGRATIONS = [`
	CREATE TABLE guild (
		guild_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, ignored_channels TEXT NOT NULL,
		voice_exclude INTEGER NOT NULL, created_at INTEGER NOT NULL
	) WITHOUT ROWID;
	CREATE TABLE message (
		guild_id TEXT, hour INTEGER, channel_id TEXT, user_id TEXT, count INTEGER NOT NULL,
		PRIMARY KEY (guild_id, hour, channel_id, user_id)
	) WITHOUT ROWID;
	CREATE INDEX message_user ON message (user_id, guild_id, hour);
	CREATE TABLE voice (
		guild_id TEXT, hour INTEGER, channel_id TEXT, user_id TEXT, state INTEGER, seconds INTEGER NOT NULL,
		PRIMARY KEY (guild_id, hour, channel_id, user_id, state)
	) WITHOUT ROWID;
	CREATE INDEX voice_user ON voice (user_id, guild_id, hour);
	CREATE TABLE activity (
		guild_id TEXT, hour INTEGER, name TEXT, seconds INTEGER NOT NULL,
		PRIMARY KEY (guild_id, hour, name)
	) WITHOUT ROWID;
	CREATE TABLE member (
		guild_id TEXT, hour INTEGER, members INTEGER, online INTEGER, idle INTEGER, dnd INTEGER,
		joins INTEGER, leaves INTEGER, PRIMARY KEY (guild_id, hour)
	) WITHOUT ROWID;
	CREATE TABLE user (
		guild_id TEXT, user_id TEXT, name TEXT NOT NULL, avatar_url TEXT, PRIMARY KEY (guild_id, user_id)
	) WITHOUT ROWID;
	CREATE TABLE channel (
		guild_id TEXT, channel_id TEXT, name TEXT NOT NULL, public INTEGER NOT NULL, PRIMARY KEY (guild_id, channel_id)
	) WITHOUT ROWID;
	CREATE TABLE private_user (user_id TEXT PRIMARY KEY) WITHOUT ROWID;
	CREATE TABLE counter (
		channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, kind TEXT NOT NULL, template TEXT NOT NULL, days INTEGER NOT NULL
	) WITHOUT ROWID;
	CREATE TABLE role_rule (
		guild_id TEXT, role_id TEXT, metric TEXT NOT NULL, threshold INTEGER NOT NULL, days INTEGER NOT NULL,
		permanent INTEGER NOT NULL, PRIMARY KEY (guild_id, role_id)
	) WITHOUT ROWID;
	CREATE TABLE role_grant (
		guild_id TEXT, role_id TEXT, user_id TEXT, PRIMARY KEY (guild_id, role_id, user_id)
	) WITHOUT ROWID;
`, `
	CREATE TABLE api_key (
		hash TEXT PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL, created_by TEXT NOT NULL,
		created_at INTEGER NOT NULL, UNIQUE (guild_id, name)
	) WITHOUT ROWID;
`];

const GUILD_TABLES = ['message', 'voice', 'activity', 'member', 'user', 'channel', 'counter', 'role_grant', 'role_rule', 'api_key', 'guild'];

interface CounterConfig {
	channelId: string;
	kind: string;
	template: string;
	days: number;
}

interface RoleConfig {
	roleId: string;
	metric: string;
	threshold: number;
	days: number;
	permanent: boolean;
}

interface GuildConfig {
	guildId: string;
	enabled: boolean;
	ignoredChannels: string[];
	voiceExclude: number;
	since: number;
	counters: CounterConfig[];
	roles: RoleConfig[];
}

interface Scope {
	userId?: string;
	channelId?: string;
}

const TOP_KINDS = ['message_users', 'voice_users', 'message_channels', 'voice_channels', 'activities'] as const;
type TopKind = typeof TOP_KINDS[number];
type Value = string | number | null;

// The server already has as many counters, roles or API keys as it may.
class LimitError extends Error {}

function createStore(file: string, { now = Date.now, timeZone }: { now?: () => number; timeZone?: string } = {}) {
	if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
	// The web page is another process: it waits for the bot's writes instead of failing.
	const db = new DatabaseSync(file, { timeout: 5000 });
	db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
	const calendar = createCalendar(timeZone);

	const statements = new Map<string, import('node:sqlite').StatementSync>();
	function prepared(sql: string) {
		let statement = statements.get(sql);
		if (!statement) statements.set(sql, statement = db.prepare(sql));
		return statement;
	}
	const all = (sql: string, ...values: Value[]): Json[] => prepared(sql).all(...values);
	const one = (sql: string, ...values: Value[]): Json => prepared(sql).get(...values);
	const run = (sql: string, ...values: Value[]) => Number(prepared(sql).run(...values).changes);

	// All of it or nothing.
	function together<T>(work: () => T): T {
		db.exec('BEGIN IMMEDIATE');
		try {
			const result = work();
			db.exec('COMMIT');
			return result;
		}
		catch (error) {
			db.exec('ROLLBACK');
			throw error;
		}
	}

	// Read again inside: the bot and the web page may both be opening a new file.
	const migrate = () => together(() => {
		const { user_version: done } = db.prepare('PRAGMA user_version').get() as Json;
		if (done > MIGRATIONS.length) throw new Error(`${file} was written by a newer version of the bot.`);
		for (const migration of MIGRATIONS.slice(done)) db.exec(migration);
		db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
	});
	try {
		migrate();
	}
	catch (error) {
		db.close();
		throw error;
	}

	// ── Settings ──

	const isEnabled = (guildId: string) => Boolean(one('SELECT 1 FROM guild WHERE guild_id = ? AND enabled = 1', guildId));
	const enabledGuilds = (): string[] => all('SELECT guild_id FROM guild WHERE enabled = 1').map((row) => row.guild_id);
	const isPrivate = (userId: string) => Boolean(one('SELECT 1 FROM private_user WHERE user_id = ?', userId));

	// As it was when somebody last talked there. One the bot never counted isn't known to be public.
	const isPublicChannel = (guildId: string, channelId: string) =>
		Boolean(one('SELECT 1 FROM channel WHERE guild_id = ? AND channel_id = ? AND public = 1', guildId, channelId));

	// null: statistics were never turned on there.
	function guildConfig(guildId: string): GuildConfig | null {
		const row = one('SELECT * FROM guild WHERE guild_id = ?', guildId);
		if (!row) return null;
		return {
			guildId,
			enabled: Boolean(row.enabled),
			ignoredChannels: JSON.parse(row.ignored_channels),
			voiceExclude: row.voice_exclude,
			since: row.created_at,
			counters: all('SELECT * FROM counter WHERE guild_id = ?', guildId)
				.map(({ channel_id: channelId, kind, template, days }) => ({ channelId, kind, template, days })),
			roles: all('SELECT * FROM role_rule WHERE guild_id = ?', guildId)
				.map(({ role_id: roleId, metric, threshold, days, permanent }) => ({ roleId, metric, threshold, days, permanent: Boolean(permanent) })),
		};
	}

	function configOf(guildId: string) {
		const config = guildConfig(guildId);
		if (!config) throw new Error(`Statistics are not turned on in ${guildId}.`);
		return config;
	}

	function turnOn(guildId: string) {
		run(
			'INSERT INTO guild VALUES (?, 1, \'[]\', ?, ?) ON CONFLICT DO UPDATE SET enabled = 1',
			guildId, VOICE.afk, now(),
		);
		return configOf(guildId);
	}

	function turnOff(guildId: string) {
		run('UPDATE guild SET enabled = 0 WHERE guild_id = ?', guildId);
	}

	function ignore(guildId: string, { channels, voice }: { channels?: string[]; voice?: number }) {
		if (channels) run('UPDATE guild SET ignored_channels = ? WHERE guild_id = ?', JSON.stringify([...new Set(channels)]), guildId);
		if (voice !== undefined) run('UPDATE guild SET voice_exclude = ? WHERE guild_id = ?', voice, guildId);
		return configOf(guildId);
	}

	// Forgets everything counted in a server, and its settings.
	function deleteGuild(guildId: string) {
		together(() => {
			for (const table of GUILD_TABLES) run(`DELETE FROM ${table} WHERE guild_id = ?`, guildId);
		});
	}

	// Private: from now on, and for everything already counted, the numbers belong to nobody. Turning it off
	// only counts from then on; what was merged can't be told apart again.
	function setPrivate(userId: string, on: boolean) {
		if (!on) {
			run('DELETE FROM private_user WHERE user_id = ?', userId);
			return;
		}
		together(() => {
			run('INSERT INTO private_user VALUES (?) ON CONFLICT DO NOTHING', userId);
			run(`INSERT INTO message SELECT guild_id, hour, channel_id, '${PRIVATE_USER}', count FROM message WHERE user_id = ?
				ON CONFLICT DO UPDATE SET count = count + excluded.count`, userId);
			run(`INSERT INTO voice SELECT guild_id, hour, channel_id, '${PRIVATE_USER}', state, seconds FROM voice WHERE user_id = ?
				ON CONFLICT DO UPDATE SET seconds = seconds + excluded.seconds`, userId);
			for (const table of ['message', 'voice', 'user']) run(`DELETE FROM ${table} WHERE user_id = ?`, userId);
		});
	}

	function addCounter(guildId: string, { channelId, kind, template, days }: CounterConfig) {
		if (configOf(guildId).counters.length >= MAX_COUNTERS) throw new LimitError('tooManyCounters');
		run('INSERT INTO counter VALUES (?, ?, ?, ?, ?)', channelId, guildId, kind, template, days);
	}

	function removeCounter(channelId: string) {
		run('DELETE FROM counter WHERE channel_id = ?', channelId);
	}

	function setRole(guildId: string, { roleId, metric, threshold, days, permanent }: RoleConfig) {
		const { roles } = configOf(guildId);
		if (roles.length >= MAX_ROLES && !roles.some((role) => role.roleId === roleId)) throw new LimitError('tooManyRoles');
		run('INSERT OR REPLACE INTO role_rule VALUES (?, ?, ?, ?, ?, ?)', guildId, roleId, metric, threshold, days, Number(permanent));
	}

	// Stops handing the role out. Whoever has it keeps it.
	function removeRole(guildId: string, roleId: string) {
		together(() => {
			for (const table of ['role_grant', 'role_rule']) run(`DELETE FROM ${table} WHERE guild_id = ? AND role_id = ?`, guildId, roleId);
		});
	}

	// Keys for the API (services/web/api.ts) that open one server. Only a hash is kept: the key itself is
	// shown once, to whoever made it. false: the server already has a key of that name.
	const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

	function addApiKey(guildId: string, { key, name, createdBy }: { key: string; name: string; createdBy: string }): boolean {
		return together(() => {
			const names = apiKeys(guildId).map(({ name: taken }) => taken);
			if (names.includes(name)) return false;
			if (names.length >= MAX_API_KEYS) throw new LimitError('tooManyApiKeys');
			run('INSERT INTO api_key VALUES (?, ?, ?, ?, ?)', hashKey(key), guildId, name, createdBy, now());
			return true;
		});
	}

	const apiKeys = (guildId: string): { name: string; createdBy: { id: string; name: string | null }; createdAt: number }[] =>
		all(
			`SELECT api_key.name, created_by, created_at, user.name AS person FROM api_key
				LEFT JOIN user ON user.guild_id = api_key.guild_id AND user.user_id = created_by
				WHERE api_key.guild_id = ? ORDER BY created_at, api_key.name`,
			guildId,
		).map((row) => ({ name: row.name, createdBy: { id: row.created_by, name: row.person }, createdAt: row.created_at }));
	const apiKeyGuild = (key: string): string | null => one('SELECT guild_id FROM api_key WHERE hash = ?', hashKey(key))?.guild_id ?? null;
	const removeApiKey = (guildId: string, name: string) => run('DELETE FROM api_key WHERE guild_id = ? AND name = ?', guildId, name) > 0;

	// ── Counting ──

	function add({ messages, voice, activities, members, users, channels }: Batch) {
		together(() => {
			// A server that switched off meanwhile gets nothing more.
			const enabled = new Set(enabledGuilds());
			const counted = <T extends { guildId: string }>(rows: T[]) => rows.filter(({ guildId }) => enabled.has(guildId));
			const hidden = new Set(all('SELECT user_id FROM private_user').map((row) => row.user_id));
			const who = (userId: string) => (hidden.has(userId) ? PRIVATE_USER : userId);

			for (const { guildId, hour, channelId, userId, count } of counted(messages)) {
				run('INSERT INTO message VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET count = count + excluded.count', guildId, hour, channelId, who(userId), count);
			}
			for (const { guildId, hour, channelId, userId, state, seconds } of counted(voice)) {
				run('INSERT INTO voice VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET seconds = seconds + excluded.seconds', guildId, hour, channelId, who(userId), state, seconds);
			}
			for (const { guildId, hour, name, seconds } of counted(activities)) {
				run('INSERT INTO activity VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET seconds = seconds + excluded.seconds', guildId, hour, name, seconds);
			}
			// Sizes: the last reading of the hour. Joins and leaves add up. Missing means not measured.
			for (const { guildId, hour, ...reading } of counted(members)) {
				const { members: size = null, online = null, idle = null, dnd = null, joins = null, leaves = null } = reading;
				run(
					`INSERT INTO member VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET
						members = coalesce(excluded.members, members), online = coalesce(excluded.online, online),
						idle = coalesce(excluded.idle, idle), dnd = coalesce(excluded.dnd, dnd),
						joins = coalesce(joins + excluded.joins, excluded.joins, joins),
						leaves = coalesce(leaves + excluded.leaves, excluded.leaves, leaves)`,
					guildId, hour, size, online, idle, dnd, joins, leaves,
				);
			}
			for (const { guildId, userId, name, avatarUrl } of counted(users)) {
				if (!hidden.has(userId)) run('INSERT OR REPLACE INTO user VALUES (?, ?, ?, ?)', guildId, userId, name, avatarUrl);
			}
			for (const { guildId, channelId, name, public: open } of counted(channels)) {
				run('INSERT OR REPLACE INTO channel VALUES (?, ?, ?, ?)', guildId, channelId, name, Number(open));
			}
		});
	}

	// ── Reading ──

	// Probe the (user, guild, hour) indexes once per allowed server, in the caller's order.
	// Leave the upper bound to overview in case the hour changes, along with channel and voice exclusions.
	function userGuildCandidates(guildIds: string[], userId: string, days: number): string[] {
		const { start } = calendar.lastDays(days, now());
		return all(
			`SELECT g.value AS guild_id FROM json_each(?) AS g
				WHERE EXISTS (SELECT 1 FROM message WHERE user_id = ? AND guild_id = g.value AND hour >= ?)
					OR EXISTS (SELECT 1 FROM voice WHERE user_id = ? AND guild_id = g.value AND hour >= ?)
				ORDER BY g.key`,
			JSON.stringify(guildIds), userId, start, userId, start,
		).map((row) => row.guild_id);
	}

	// The conditions for what counts in a server from hour `start` up to `end`.
	function counts(table: 'message' | 'voice', { guildId, ignoredChannels, voiceExclude }: GuildConfig, start: number, end: number, { userId, channelId }: Scope = {}) {
		const conditions = ['guild_id = ?', 'hour >= ?', 'hour < ?', 'channel_id NOT IN (SELECT value FROM json_each(?))'];
		const values: Value[] = [guildId, start, end, JSON.stringify(ignoredChannels)];
		const also = (condition: string, value: Value) => {
			conditions.push(condition);
			values.push(value);
		};
		if (table === 'voice') also('(state & ?) = 0', voiceExclude);
		if (userId) also('user_id = ?', userId);
		if (channelId) also('channel_id = ?', channelId);
		return { where: conditions.join(' AND '), values, amount: table === 'voice' ? 'seconds' : 'count' };
	}

	type Counts = ['message' | 'voice', GuildConfig, number, number, Scope?];

	function total(...of: Counts): number {
		const { where, values, amount } = counts(...of);
		return one(`SELECT coalesce(sum(${amount}), 0) AS total FROM ${of[0]} WHERE ${where}`, ...values).total;
	}

	function byHour(...of: Counts): { hour: number; total: number }[] {
		const { where, values, amount } = counts(...of);
		return all(`SELECT hour, sum(${amount}) AS total FROM ${of[0]} WHERE ${where} GROUP BY hour`, ...values);
	}

	// Everyone's total, most first. Only totals of at least `least`.
	function ranking(column: 'user_id' | 'channel_id', [table, ...rest]: Counts, { least = 1, limit = -1 } = {}): { id: string; total: number }[] {
		const { where, values, amount } = counts(table, ...rest);
		const known = column === 'user_id' ? ` AND user_id <> '${PRIVATE_USER}'` : '';
		return all(
			`SELECT ${column} AS id, sum(${amount}) AS total FROM ${table} WHERE ${where}${known} GROUP BY ${column} HAVING total >= ? ORDER BY total DESC, id LIMIT ?`,
			...values, least, limit,
		);
	}

	// The place somebody with this total takes among everyone.
	const place = (amount: number, ...of: Counts) => (amount ? ranking('user_id', of, { least: amount + 1 }).length + 1 : null);

	function period(days: number) {
		const at = now();
		const { dates, start } = calendar.lastDays(days, at);
		// Hours are the smallest unit: the current one is included as far as it got.
		return { dates, start, end: hourOf(at) + 1 };
	}

	function memberNumbers(guildId: string, start: number, end: number) {
		const scope = 'FROM member WHERE guild_id = ? AND hour >= ? AND hour < ?';
		const size = (order: string) => one(`SELECT members ${scope} AND members IS NOT NULL ORDER BY hour ${order} LIMIT 1`, guildId, start, end)?.members ?? null;
		const last = size('DESC');
		const { online, peak, joins, leaves } = one(`SELECT avg(online) AS online, max(online) AS peak, sum(joins) AS joins, sum(leaves) AS leaves ${scope}`, guildId, start, end);
		return {
			count: last,
			change: last === null ? null : last - size('ASC'),
			onlineAverage: online === null ? null : Math.round(online),
			onlinePeak: peak,
			joins,
			leaves,
		};
	}

	// Totals, the same stretch of time just before, and one value per day, oldest first.
	function overview(guildId: string, days: number, scope: Scope = {}) {
		const guild = configOf(guildId);
		const { dates, start, end } = period(days);
		const back = days * DAY_HOURS;
		const daily = new Map(dates.map((date) => [date, { date, messages: 0, voiceSeconds: 0 }]));
		for (const { hour, total: amount } of byHour('message', guild, start, end, scope)) daily.get(calendar.local(hour).date)!.messages += amount;
		for (const { hour, total: amount } of byHour('voice', guild, start, end, scope)) daily.get(calendar.local(hour).date)!.voiceSeconds += amount;
		const sum = (field: 'messages' | 'voiceSeconds') => [...daily.values()].reduce((so, day) => so + day[field], 0);
		const messages = sum('messages');
		const voiceSeconds = sum('voiceSeconds');

		const talkers = ranking('user_id', ['message', guild, start, end, scope]);
		const speakers = ranking('user_id', ['voice', guild, start, end, scope]);
		return {
			days,
			since: new Date(guild.since).toISOString(),
			messages,
			voiceSeconds,
			activeUsers: new Set([...talkers, ...speakers].map(({ id }) => id)).size,
			previous: {
				messages: total('message', guild, start - back, end - back, scope),
				voiceSeconds: total('voice', guild, start - back, end - back, scope),
			},
			daily: [...daily.values()],
			// Among everyone, so only asked for one person.
			ranks: scope.userId
				? { messages: place(messages, 'message', guild, start, end), voice: place(voiceSeconds, 'voice', guild, start, end) }
				: null,
			members: memberNumbers(guildId, start, end),
		};
	}

	// Per weekday (Monday first) and hour of the day: 7 rows of 24.
	function heatmap(guildId: string, days: number) {
		const guild = configOf(guildId);
		const { start, end } = period(days);
		const grid = (table: 'message' | 'voice') => {
			const rows = Array.from({ length: 7 }, () => new Array<number>(DAY_HOURS).fill(0));
			for (const { hour, total: amount } of byHour(table, guild, start, end)) {
				const at = calendar.local(hour);
				rows[at.weekday][at.hour] += amount;
			}
			return rows;
		};
		return { messages: grid('message'), voiceSeconds: grid('voice') };
	}

	// The highest totals. Voice and games in seconds.
	function top(guildId: string, kind: TopKind, days: number, limit: number, scope: Scope = {}): Json[] {
		const guild = configOf(guildId);
		const { start, end } = period(days);
		if (kind === 'activities') {
			return all(
				'SELECT NULL AS id, name, sum(seconds) AS value FROM activity WHERE guild_id = ? AND hour >= ? AND hour < ? GROUP BY name ORDER BY value DESC, name LIMIT ?',
				guildId, start, end, limit,
			);
		}
		const table = kind.startsWith('message') ? 'message' : 'voice';
		const people = kind.endsWith('users');
		return ranking(people ? 'user_id' : 'channel_id', [table, guild, start, end, scope], { limit }).map(({ id, total: value }) => {
			if (people) {
				const user = one('SELECT name, avatar_url FROM user WHERE guild_id = ? AND user_id = ?', guildId, id);
				return { id, name: user?.name ?? null, avatarUrl: user?.avatar_url ?? null, value };
			}
			const channel = one('SELECT name, public FROM channel WHERE guild_id = ? AND channel_id = ?', guildId, id);
			return { id, name: channel?.name ?? null, public: Boolean(channel?.public), value };
		});
	}

	// ── Roles for active members ──

	const grantedTo = (guildId: string, roleId: string): string[] =>
		all('SELECT user_id FROM role_grant WHERE guild_id = ? AND role_id = ?', guildId, roleId).map((row) => row.user_id);

	// Per role: who earned it and doesn't have it from the bot yet, and who no longer qualifies.
	function roleChanges(guildId: string) {
		const guild = configOf(guildId);
		return guild.roles.map(({ roleId, metric, threshold, days, permanent }) => {
			const { start, end } = period(days);
			const rows = metric === 'messages'
				? ranking('user_id', ['message', guild, start, end], { least: threshold })
				: ranking('user_id', ['voice', guild, start, end], { least: threshold * 60 });
			const earned = new Set(rows.map(({ id }) => id));
			const granted = new Set(grantedTo(guildId, roleId));
			return {
				roleId,
				add: [...earned].filter((id) => !granted.has(id)),
				remove: permanent ? [] : [...granted].filter((id) => !earned.has(id)),
			};
		});
	}

	function saveGrants(guildId: string, roleId: string, { granted, removed }: { granted: string[]; removed: string[] }) {
		together(() => {
			for (const userId of removed) run('DELETE FROM role_grant WHERE guild_id = ? AND role_id = ? AND user_id = ?', guildId, roleId, userId);
			// The rule may have been removed while the bot was handing out roles.
			if (!one('SELECT 1 FROM role_rule WHERE guild_id = ? AND role_id = ?', guildId, roleId)) return;
			for (const userId of granted) run('INSERT INTO role_grant VALUES (?, ?, ?) ON CONFLICT DO NOTHING', guildId, roleId, userId);
		});
	}

	return {
		timeZone: calendar.timeZone,
		timezoneName: calendar.name,
		addApiKey, apiKeys, apiKeyGuild, removeApiKey, isPublicChannel,
		isEnabled, enabledGuilds, userGuildCandidates, isPrivate, guildConfig, turnOn, turnOff, ignore, deleteGuild, setPrivate,
		addCounter, removeCounter, setRole, removeRole,
		add, overview, heatmap, top, roleChanges, saveGrants,
		close: () => db.close(),
	};
}

type Store = ReturnType<typeof createStore>;

let store: Store | null = null;
// The one of this process, opened when first needed.
const getStore = () => (store ??= createStore(path.join(DATA_DIR, 'stats.db')));

const api = { createStore, getStore, LimitError, TOP_KINDS };
module.exports = api;
export type Api = typeof api;
export type { CounterConfig, GuildConfig, RoleConfig, Store, TopKind };
