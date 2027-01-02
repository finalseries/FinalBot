import type { Json } from '../types.ts';
const { AuditLogEvent, Events, GatewayIntentBits, Partials, RESTJSONErrorCodes, escapeMarkdown }: typeof import('discord.js') = require('discord.js');
const { onShutdown }: import('../lifecycle.ts').Api = require('../lifecycle.ts');
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');
const { hubOfRoom, isHub }: import('../voiceHubs.ts').Api = require('../voiceHubs.ts');
const { createCalendar, pickTimezone }: import('../stats/time.ts').Api = require('../stats/time.ts');
const { auditCard }: import('./audit.ts').Api = require('./audit.ts');
const { createSender }: import('./sender.ts').Api = require('./sender.ts');
const { getStore }: import('./store.ts').Api = require('./store.ts');
const { COLORS, MAX_DESCRIPTION, clip, lines, person, place, quote, when }: import('./text.ts').Api = require('./text.ts');
import type { Card } from './sender.ts';
import type { Category, LogStore } from './store.ts';

const log = createLogger('logger');

// Watches the servers that turned the server log on (/logger on) and posts what happens there. Messages,
// people coming and going, and voice come from their own events; everything else from the audit log.
// What this bot does itself (rooms of /voice-hub, counters, parsed links) is left out.

type Client = import('discord.js').Client;
type Guild = import('discord.js').Guild;
type GuildMember = import('discord.js').GuildMember | import('discord.js').PartialGuildMember;
type User = import('discord.js').User | import('discord.js').PartialUser;
type Message = import('discord.js').Message | import('discord.js').PartialMessage;
type VoiceState = import('discord.js').VoiceState;

// Privileged intents: they must also be switched on in the Developer Portal, or the login fails.
const intents = [
	GatewayIntentBits.GuildMessages,
	GatewayIntentBits.GuildVoiceStates,
	GatewayIntentBits.GuildModeration,
	...(process.env.LOGGER_CONTENT_INTENT === 'true' ? [GatewayIntentBits.MessageContent] : []),
	...(process.env.LOGGER_MEMBERS_INTENT === 'true' ? [GatewayIntentBits.GuildMembers] : []),
];
// Without them, news about a message or a member the bot has not seen is dropped.
const partials = [Partials.Message, Partials.GuildMember];

// Another feature may have asked for the intent, so the client is what counts.
const readsContent = (client: Client) => client.options.intents.has(GatewayIntentBits.MessageContent);
const seesMembers = (client: Client) => client.options.intents.has(GatewayIntentBits.GuildMembers);

// How long the audit log entry for a deletion may take to arrive.
const AUDIT_DELAY_MS = 1500;
// Discord adds later deletions to an entry it already made, for a while.
const DELETION_MS = 60 * 60 * 1000;
// An entry that waited longer than this for its event belongs to one the bot missed.
const CLAIM_MS = 10 * 1000;
// An edit is only recognised by its time when the bot did not see the message before.
const FRESH_EDIT_MS = 10 * 1000;
const PRUNE_MS = 60 * 60 * 1000;
const QUOTE = 3600;
const QUOTE_EDIT = 1800;

// An audit log entry for deleted messages: count of them, of which claimed have a card.
interface Deletion {
	id: string;
	guildId: string;
	channelId: string;
	// null: a bulk deletion.
	authorId: string | null;
	executorId: string | null;
	count: number;
	claimed: number;
	// When count last grew.
	at: number;
}

function messageText(message: Message) {
	const forwarded = message.messageSnapshots?.first();
	return [
		message.content,
		forwarded && `[转发] ${forwarded.content || '（没有文字）'}`,
		message.poll && `[投票] ${message.poll.question.text}`,
	].filter(Boolean).join('\n');
}

const fileNames = (message: Message) =>
	[...(message.attachments?.values() ?? []), ...(message.stickers?.values() ?? [])].map(({ name }) => name).filter(Boolean).join('、');

const now = () => new Date().toISOString();
// A room of /voice-hub is deleted as soon as it's empty.
const placeOf = (channel: { id: string; name?: string | null }) => place(channel, hubOfRoom(channel.id) !== undefined);

function startServerLog(client: import('discord.js').Client<true>, { store = getStore(), auditDelayMs = AUDIT_DELAY_MS, collectMs, hasPage = Boolean(process.env.WEB_PUBLIC_URL) }: {
	store?: LogStore;
	auditDelayMs?: number;
	collectMs?: number;
	// Without the web page nobody could read what is kept, so nothing is.
	hasPage?: boolean;
} = {}) {
	const me = client.user.id;
	const content = readsContent(client);
	const timeZone = pickTimezone();
	// Swedish writes a time as 2027-01-02 21:04:05.
	const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' });

	const sender = createSender({
		collectMs,
		async deliver(channelId, cards) {
			const channel = client.channels.cache.get(channelId);
			if (!channel?.isSendable() || channel.isDMBased()) return;
			try {
				await channel.send({
					embeds: cards.map(({ embed }) => embed),
					files: cards.flatMap(({ file }) => (file ? [{ name: file.name, attachment: Buffer.from(file.text) }] : [])),
					allowedMentions: { parse: [] },
				});
			}
			catch (error) {
				if (error.code !== RESTJSONErrorCodes.UnknownChannel) throw error;
				store.forgetChannel(channel.guildId, channelId);
			}
		},
	});

	function post(guildId: string, category: Category, card: Card) {
		const channelId = store.channelFor(guildId, category);
		if (!channelId) return;
		sender.push(channelId, card);
		if (!hasPage || !store.keepDays(guildId)) return;
		const { title = '', color = COLORS.other, description = '' } = card.embed;
		store.record(guildId, { category, title, color, text: description, names: namesIn(description, guildId), file: card.file?.text });
	}

	// What the mentions in a card are called: Discord shows that itself, the web page can't.
	function namesIn(text: string, guildId: string) {
		const guild = client.guilds.cache.get(guildId);
		const names: Record<string, string> = {};
		for (const [, kind, id] of text.matchAll(/<(@&|@|#)(\d+)>/g)) {
			const channel = client.channels.cache.get(id) as Json;
			// Somebody can write the id of a channel in another server: its name is none of this one's business.
			const name = kind === '#' ? channel?.guildId === guildId && channel
				: kind === '@&' ? guild?.roles.cache.get(id)
					: guild?.members.cache.get(id) ?? client.users.cache.get(id);
			if (name) names[id] = name.displayName ?? name.name;
		}
		return names;
	}

	// A thread follows its channel, and a channel its category.
	function isIgnored(guildId: string, channel: Json) {
		const ignored = store.ignored(guildId);
		for (let current = channel; current; current = current.parent) if (ignored.includes(current.id)) return true;
		return false;
	}

	let deletions: Deletion[] = [];

	function noteDeletion(entry: Json, guildId: string) {
		const bulk = entry.action === AuditLogEvent.MessageBulkDelete;
		deletions = deletions.filter(({ at }) => at > Date.now() - DELETION_MS);
		deletions.push({
			id: entry.id,
			guildId,
			channelId: bulk ? entry.targetId : entry.extra.channel.id,
			authorId: bulk ? null : entry.targetId,
			executorId: entry.executorId,
			// However many messages a bulk deletion took, it is one event.
			count: bulk ? 1 : entry.extra.count,
			claimed: 0,
			at: Date.now(),
		});
	}

	// Discord doesn't say who deleted a message: its audit log does, a moment later, and only when it was
	// somebody other than the author. authorId undefined: the bot never saw the message.
	async function claimDeletion(guild: Guild, channelId: string, authorId: string | null | undefined) {
		await new Promise((resolve) => setTimeout(resolve, auditDelayMs));
		const isFresh = ({ at }: Deletion) => at > Date.now() - CLAIM_MS;
		const open = () => candidates.filter((entry) => entry.count > entry.claimed && isFresh(entry));
		const candidates = deletions.filter((entry) => entry.guildId === guild.id && entry.channelId === channelId
			&& (authorId === undefined ? entry.authorId !== null : entry.authorId === authorId));
		if (candidates.length && !open().length && authorId !== null) {
			// The bot isn't told when a deletion is added to an entry it already has.
			const { entries } = await guild.fetchAuditLogs({ type: AuditLogEvent.MessageDelete, limit: 50 });
			for (const entry of candidates) {
				const count = entries.get(entry.id)?.extra.count ?? 0;
				if (count <= entry.count) continue;
				if (!isFresh(entry)) entry.claimed = entry.count;
				Object.assign(entry, { count, at: Date.now() });
			}
		}
		const found = open();
		// More than one entry fits a message the bot never saw: better no name than the wrong one.
		if (!found.length || (authorId === undefined && found.length > 1)) return null;
		const entry = found[found.length - 1];
		entry.claimed++;
		return entry;
	}

	const findDeletion = (guild: Guild, channelId: string, authorId: string | null | undefined) =>
		claimDeletion(guild, channelId, authorId).catch((error: Json) => {
			log.warn('Could not read the audit log:', error.message);
			return null;
		});

	async function onMessageDelete(message: Message) {
		const { guild, author, channel } = message;
		if (!guild || !store.channelFor(guild.id, 'messages') || isIgnored(guild.id, channel)) return;
		// A bot's message takes its entry too, or the next message the bot never saw would get it.
		const deletion = await findDeletion(guild, message.channelId, author?.id);
		if (deletion?.executorId === me || (!message.partial && (message.author.bot || message.system))) return;
		const authorId = author?.id ?? deletion?.authorId;
		const text = messageText(message);
		const missing = message.partial ? '（bot 没见过这则讯息，不知道原文）' : content ? '' : '（bot 没有开启读取讯息内容）';
		post(guild.id, 'messages', { embed: {
			title: '删除讯息',
			color: COLORS.removed,
			description: clip(lines([
				['作者', authorId && person(authorId, author)],
				['频道', placeOf(channel as Json)],
				['发送时间', when(message.createdTimestamp)],
				['删除者', deletion?.executorId && person(deletion.executorId, client.users.cache.get(deletion.executorId))],
				['附件', fileNames(message)],
				['原文', text ? `\n${quote(text, QUOTE)}` : missing],
			]), MAX_DESCRIPTION),
			footer: { text: `讯息 ID ${message.id}` },
			timestamp: now(),
		} });
	}

	async function onBulkDelete(messages: import('discord.js').ReadonlyCollection<string, Message>, channel: import('discord.js').GuildTextBasedChannel) {
		const { guild } = channel;
		if (!store.channelFor(guild.id, 'messages') || isIgnored(guild.id, channel)) return;
		const deletion = await findDeletion(guild, channel.id, null);
		if (deletion?.executorId === me) return;
		const seen = [...messages.values()].filter((message) => !message.partial).sort((a, b) => a.createdTimestamp - b.createdTimestamp);
		const transcript = seen.map((message) =>
			`[${clock.format(message.createdAt)}] ${message.author!.username} (${message.author!.id})\n${[messageText(message), fileNames(message) && `[附件] ${fileNames(message)}`].filter(Boolean).join('\n') || '（没有文字）'}\n`).join('\n');
		post(guild.id, 'messages', {
			embed: {
				title: '批量删除讯息',
				color: COLORS.removed,
				description: lines([
					['频道', placeOf(channel)],
					['数量', `${messages.size} 则${seen.length < messages.size ? `，其中 ${messages.size - seen.length} 则 bot 没见过，不知道原文` : ''}`],
					['删除者', deletion?.executorId && person(deletion.executorId, client.users.cache.get(deletion.executorId))],
					['原文', transcript && `见附件（${createCalendar(timeZone).name}）`],
				]),
				timestamp: now(),
			},
			file: transcript ? { name: `deleted-${messages.firstKey()}.txt`, text: transcript } : undefined,
		});
	}

	// Also sent when a link preview appears or a message is pinned.
	function onMessageUpdate(before: Message, after: Message) {
		const { guild, author } = after;
		if (!content || !guild || !author || author.bot || !store.channelFor(guild.id, 'messages') || isIgnored(guild.id, after.channel)) return;
		if (before.partial ? Date.now() - (after.editedTimestamp ?? 0) > FRESH_EDIT_MS : before.content === after.content) return;
		post(guild.id, 'messages', { embed: {
			title: '编辑讯息',
			color: COLORS.changed,
			description: lines([
				['作者', person(author.id, author)],
				['频道', placeOf(after.channel as Json)],
				['讯息', after.url],
				['改前', before.partial ? '（bot 没见过这则讯息，不知道原文）' : before.content ? `\n${quote(before.content, QUOTE_EDIT)}` : '（没有文字）'],
				['改后', after.content ? `\n${quote(after.content, QUOTE_EDIT)}` : '（没有文字）'],
			]),
			footer: { text: `讯息 ID ${after.id}` },
			timestamp: now(),
		} });
	}

	function memberCard(title: string, color: number, user: User, rows: Parameters<typeof lines>[0]): Card {
		return { embed: {
			title,
			color,
			description: lines([['成员', person(user.id, user)], ...rows]),
			thumbnail: { url: user.displayAvatarURL({ size: 64 }) },
			footer: { text: `ID ${user.id}` },
			timestamp: now(),
		} };
	}

	// A bot being added has its own audit log entry, which says who added it.
	function onJoin({ guild, user }: GuildMember) {
		if (user.bot) return;
		post(guild.id, 'members', memberCard('成员加入', COLORS.added, user, [
			['帐号建立于', `${when(user.createdTimestamp)}（${when(user.createdTimestamp, 'R')}）`],
			['目前人数', String(guild.memberCount)],
		]));
	}

	function onLeave({ guild, user, joinedTimestamp, roles, partial }: GuildMember) {
		if (user.id === me) return;
		const held = roles.cache.filter(({ id }) => id !== guild.id).map(({ id }) => `<@&${id}>`);
		post(guild.id, 'members', memberCard('成员离开', COLORS.removed, user, [
			['加入于', joinedTimestamp ? `${when(joinedTimestamp)}（${when(joinedTimestamp, 'R')}）` : null],
			['备注', partial && 'bot 没见过这位成员，不知道加入时间和身分组'],
			['身分组', held.length > 30 ? `${held.slice(0, 30).join(' ')} 等 ${held.length} 个` : held.join(' ')],
			['目前人数', String(guild.memberCount)],
		]));
	}

	function onUserUpdate(before: User, after: User) {
		if (before.partial || after.bot) return;
		const change = (from: string | null, to: string | null) => from !== to && `${escapeMarkdown(from ?? '无')} → ${escapeMarkdown(to ?? '无')}`;
		const names = lines([
			['用户名', change(before.username, after.username)],
			['显示名称', change(before.globalName, after.globalName)],
		]);
		if (!names) return;
		for (const guild of client.guilds.cache.values()) {
			if (!guild.members.cache.has(after.id)) continue;
			const card = memberCard('成员改名', COLORS.changed, after, []);
			card.embed.description += `\n${names}`;
			post(guild.id, 'members', card);
		}
	}

	// Whoever joins an entrance of /voice-hub is moved to a room right away: that is one arrival, in the room.
	function onVoice(before: VoiceState, after: VoiceState) {
		const { guild } = after;
		if (before.channelId === after.channelId || after.member?.user.bot || !store.channelFor(guild.id, 'voice')) return;
		const visible = ({ channel }: VoiceState) => (channel && !isHub(channel.id) && !isIgnored(guild.id, channel) ? channel : null);
		const [from, to] = [visible(before), visible(after)];
		if (!from && !to) return;
		const [title, color] = from && to ? ['切换语音频道', COLORS.changed] as const
			: to ? ['进入语音频道', COLORS.added] as const
				: ['离开语音频道', COLORS.removed] as const;
		post(guild.id, 'voice', { embed: {
			title,
			color,
			description: lines([
				['成员', person(after.id, after.member?.user)],
				['频道', [from, to].filter((channel) => channel !== null).map(placeOf).join(' → ')],
			]),
			footer: { text: `ID ${after.id}` },
			timestamp: now(),
		} });
	}

	function onAuditEntry(entry: Json, guild: Guild) {
		if (entry.action === AuditLogEvent.MessageDelete || entry.action === AuditLogEvent.MessageBulkDelete) {
			noteDeletion(entry, guild.id);
			return;
		}
		if (entry.executorId === me) return;
		const { category, card } = auditCard(entry, guild);
		const inChannel = category === 'messages' || category === 'voice';
		if (inChannel && isIgnored(guild.id, guild.channels.cache.get(entry.extra?.channel?.id ?? entry.targetId))) return;
		post(guild.id, category, card);
	}

	// Cards still waiting for the audit log.
	const pending = new Set<Promise<unknown>>();
	// Starts right away: discord.js changes the same objects when the next event comes in.
	const guarded = <T extends unknown[]>(handler: (...args: T) => unknown) => (...args: T) => {
		const work = (async () => handler(...args))()
			.catch((error: Json) => log.warn('Could not log an event:', error.message))
			.finally(() => pending.delete(work));
		pending.add(work);
	};
	client.on(Events.MessageDelete, guarded(onMessageDelete));
	client.on(Events.MessageBulkDelete, guarded(onBulkDelete));
	client.on(Events.MessageUpdate, guarded(onMessageUpdate));
	client.on(Events.GuildMemberAdd, guarded(onJoin));
	client.on(Events.GuildMemberRemove, guarded(onLeave));
	client.on(Events.UserUpdate, guarded(onUserUpdate));
	client.on(Events.VoiceStateUpdate, guarded(onVoice));
	client.on(Events.GuildAuditLogEntryCreate, guarded(onAuditEntry));
	client.on(Events.ChannelDelete, guarded((channel: import('discord.js').DMChannel | import('discord.js').NonThreadGuildBasedChannel) => {
		if (!channel.isDMBased()) store.forgetChannel(channel.guildId, channel.id);
	}));
	client.on(Events.GuildDelete, guarded((guild: Guild) => {
		// An outage also fires GuildDelete.
		if (guild.available) store.forgetGuild(guild.id);
	}));

	client.on(Events.GuildCreate, guarded((guild: Guild) => store.addGuild(guild.id)));
	store.setGuilds([...client.guilds.cache.keys()]);
	store.setSees(content, seesMembers(client));
	const prune = guarded(() => store.prune());
	prune();
	setInterval(prune, PRUNE_MS).unref();

	async function flush() {
		await Promise.all(pending);
		await sender.flush();
	}
	// Before the bot leaves Discord.
	onShutdown('drain', flush);
	return { flush };
}

const api = { intents, partials, readsContent, seesMembers, startServerLog };
module.exports = api;
export type Api = typeof api;
