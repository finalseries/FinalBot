import type { Json } from '../types.ts';
const { PermissionFlagsBits }: typeof import('discord.js') = require('discord.js');
const { allows, missingToPost }: import('../serverLog/permissions.ts').Api = require('../serverLog/permissions.ts');
const { ALL_CATEGORIES, CATEGORIES, DEFAULT_KEEP, KEEP_DAYS, keepName, keepPhrase }: import('../serverLog/store.ts').Api = require('../serverLog/store.ts');
const { COLORS, lines, person }: import('../serverLog/text.ts').Api = require('../serverLog/text.ts');
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');
const { startOfDay }: import('../stats/time.ts').Api = require('../stats/time.ts');
import type { Category, LogStore } from '../serverLog/store.ts';
import type { ChannelAccess, Directory } from './directory.ts';
import type { DiscordUser, ManagedGuild } from './discord.ts';

const log = createLogger('web');

// The server log on the web page: the same settings as /logger, and the entries a server keeps.
// Whoever manages the server may change where things are logged, among the channels they can see. Entries hold
// messages of every channel, so only the owner and administrators read them or decide how long they stay.

const PAGE_SIZE = 50;
const MAX_IGNORED = 50;
const MAX_TEXT = 100;
const GUILD_TEXT = 0;
const KINDS: Record<number, string> = { 0: 'text', 2: 'voice', 4: 'category', 5: 'text', 13: 'voice', 15: 'forum', 16: 'forum' };

// Answers with this status and { error: code }.
class Refused extends Error {
	status: number;
	constructor(status: number, code: string) {
		super(code);
		// app.ts knows it by this: it must not load discord.js for it.
		this.name = 'Refused';
		this.status = status;
	}
}
const badRequest = () => new Refused(400, 'badRequest');
const adminsOnly = () => new Refused(403, 'adminsOnly');

function createServerLog({ store, directory, timeZone }: { store: LogStore; directory: Pick<Directory, 'channels'>; timeZone: string }) {
	async function look(guildId: string, userId: string) {
		const found = await directory.channels(guildId, userId);
		if (!found) throw new Refused(404, 'notFound');
		return { ...found, channels: found.channels.filter(({ type }) => type in KINDS) };
	}

	async function settings(guild: ManagedGuild, userId: string) {
		const { bot, channels } = await look(guild.id, userId);
		const { channels: routes, ignored, keepDays } = store.guildLog(guild.id);
		const sees = store.sees();
		const visible = new Map(channels.filter(({ visible: isVisible }) => isVisible).map((channel) => [channel.id, channel]));
		const name = (id: string) => ({ id, name: visible.get(id)?.name ?? null });
		return {
			categories: ALL_CATEGORIES.map((id) => ({ id, name: CATEGORIES[id], channel: routes[id] ? name(routes[id]) : null })),
			ignored: ignored.map(name),
			keepDays,
			keepChoices: KEEP_DAYS.map((days) => ({ days, name: keepName(days) })),
			keepDefault: DEFAULT_KEEP,
			isAdmin: guild.seesAll,
			channels: [...visible.values()].map(({ id, name: called, type, parentId, public: isPublic, bot: may }: ChannelAccess) => ({
				id,
				name: called,
				kind: KINDS[type],
				// null: no category, or one this person can't see.
				parent: (parentId && visible.get(parentId)?.name) || null,
				public: isPublic,
				// null: can't hold a log at all.
				missing: type === GUILD_TEXT ? missingToPost(may) : null,
			})),
			gaps: [
				!allows(bot, PermissionFlagsBits.ViewAuditLog) && 'auditLog',
				sees && !sees.content && 'content',
				sees && !sees.members && 'members',
			].filter(Boolean),
		};
	}

	// One change at a time: { categories, channelId }, { ignore, on } or { keepDays }.
	async function change(guild: ManagedGuild, user: DiscordUser, body: Json) {
		const { categories, channelId, ignore, on, keepDays } = body ?? {};
		const { channels } = await look(guild.id, user.id);
		const wanted = categories === undefined ? ignore : channelId;
		const chosen = channels.find(({ id, visible }) => visible && id === wanted);
		let row: [string, string];
		if (categories !== undefined) {
			if (!Array.isArray(categories) || !categories.length || !categories.every((one) => ALL_CATEGORIES.includes(one))) throw badRequest();
			if (channelId !== null && chosen?.type !== GUILD_TEXT) throw badRequest();
			if (chosen && missingToPost(chosen.bot).length) throw new Refused(409, 'missingPermissions');
			store.setChannel(guild.id, categories, channelId);
			row = [categories.map((one: Category) => CATEGORIES[one]).join('、'), channelId ? `发到 <#${channelId}>` : '停止记录'];
		}
		else if (ignore !== undefined) {
			if (typeof ignore !== 'string' || typeof on !== 'boolean' || (on && !chosen)) throw badRequest();
			const ignored = store.ignored(guild.id);
			// Nothing to do. What is taken off the list must have been on it: the name goes into the log.
			if (ignored.includes(ignore) === on) return;
			// Or messages of a channel they can't see would be posted where they can.
			if (!on && !chosen && !guild.seesAll) throw adminsOnly();
			if (on && ignored.length >= MAX_IGNORED) throw new Refused(409, 'tooMany');
			store.setIgnored(guild.id, ignore, on);
			row = [on ? '不再记录' : '重新记录', `<#${ignore}>`];
		}
		else {
			if (!guild.seesAll) throw adminsOnly();
			if (keepDays !== 0 && !KEEP_DAYS.includes(keepDays)) throw badRequest();
			store.setKeepDays(guild.id, keepDays);
			row = ['网页上的记录', keepPhrase(keepDays)];
		}
		log.info(`${user.id} changed the server log of ${guild.id}: ${row.join(' ')}`);
		// Somebody who turns the log off shouldn't be able to do so unseen.
		if (!store.keepDays(guild.id)) return;
		const text = lines([['操作者', person(user.id)], row]);
		const names = { [user.id]: user.name, ...(chosen && { [chosen.id]: chosen.name }) };
		store.record(guild.id, { category: 'server', title: '日志设定变更（网页）', color: COLORS.changed, text, names });
	}

	const day = (value: unknown, daysLater = 0) => {
		if (value === undefined || value === '') return undefined;
		const start = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? startOfDay(value, timeZone, daysLater) : NaN;
		if (Number.isNaN(start)) throw badRequest();
		return start;
	};

	function entries(guild: ManagedGuild, { category, q, from, to, before }: Json) {
		if (!guild.seesAll) throw adminsOnly();
		if (category && !ALL_CATEGORIES.includes(category)) throw badRequest();
		if (q !== undefined && (typeof q !== 'string' || q.length > MAX_TEXT)) throw badRequest();
		if (before !== undefined && !/^\d{1,15}$/.test(String(before))) throw badRequest();
		// One more than is shown, to know whether there are any.
		const found = store.entries(guild.id, {
			category: category || undefined,
			text: q?.trim(),
			from: day(from),
			to: day(to, 1),
			before: before === undefined ? undefined : Number(before),
			limit: PAGE_SIZE + 1,
		});
		const shown = found.slice(0, PAGE_SIZE);
		return { keepDays: store.keepDays(guild.id), entries: shown, next: found.length > PAGE_SIZE ? shown[PAGE_SIZE - 1].id : null };
	}

	function file(guild: ManagedGuild, id: string) {
		if (!guild.seesAll) throw adminsOnly();
		const text = /^\d{1,15}$/.test(id) ? store.file(guild.id, Number(id)) : null;
		if (text === null) throw new Refused(404, 'notFound');
		return { text };
	}

	return { guilds: store.guilds, settings, change, entries, file, timeZone };
}

type ServerLog = ReturnType<typeof createServerLog>;

const api = { createServerLog, Refused };
module.exports = api;
export type Api = typeof api;
export type { ServerLog };
