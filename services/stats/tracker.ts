import type { Json } from '../types.ts';
const { ActivityType, Events, GatewayIntentBits, PermissionFlagsBits }: typeof import('discord.js') = require('discord.js');
const { adminApiEnabled, statsRequest }: import('../adminApi.ts').Api = require('../adminApi.ts');
const { isShuttingDown, onShutdown }: import('../lifecycle.ts').Api = require('../lifecycle.ts');
const { hubOfRoom, isHub }: import('../voiceHubs.ts').Api = require('../voiceHubs.ts');
const { createCollector, VOICE }: import('./collector.ts').Api = require('./collector.ts');
const { updateCounters }: import('./counters.ts').Api = require('./counters.ts');
const { updateRoles }: import('./roles.ts').Api = require('./roles.ts');
import type { VoicePresence } from './collector.ts';

type Client = import('discord.js').Client;
type Guild = import('discord.js').Guild;
type VoiceState = import('discord.js').VoiceState;

// Watches the servers that turned statistics on (/stats-admin on) and reports to the admin, which
// keeps the numbers and each server's settings.

const TICK_MS = 60 * 1000;
// Discord lets a channel be renamed twice in 10 minutes.
const COUNTER_MS = 10 * TICK_MS;
const ROLE_MS = 30 * TICK_MS;

// Privileged intents: they must also be switched on in the Developer Portal, or the login fails.
const membersIntent = process.env.STATS_MEMBERS_INTENT === 'true';
const presenceIntent = process.env.STATS_PRESENCE_INTENT === 'true';
const intents = adminApiEnabled
	? [
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.GuildVoiceStates,
		...(membersIntent ? [GatewayIntentBits.GuildMembers] : []),
		...(presenceIntent ? [GatewayIntentBits.GuildPresences] : []),
	]
	: [];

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
	counters: CounterConfig[];
	roles: RoleConfig[];
}

// null until the admin has answered once.
let guilds: Map<string, GuildConfig> | null = null;
let privateUsers = new Set<string>();
// Bumped by every change made here, so a config read that started earlier doesn't undo it.
let changes = 0;
let configFailed = false;
const collector = createCollector({ send: (batch) => statsRequest('POST', '/report', batch) });

const guildConfig = (guildId: string) => guilds?.get(guildId) ?? null;
const isOn = (guildId: string | null | undefined): guildId is string => Boolean(guildId && guilds?.get(guildId)?.enabled);
const isLoaded = () => guilds !== null;
const isPrivate = (userId: string) => privateUsers.has(userId);

// The admin's answer to a change: in effect at once, without waiting for the next refresh.
function saveConfig(config: GuildConfig) {
	changes++;
	guilds ??= new Map();
	guilds.set(config.guildId, config);
	if (!config.enabled) collector.forget(config.guildId);
	return config;
}

function dropConfig(guildId: string) {
	changes++;
	guilds?.delete(guildId);
	collector.forget(guildId);
}

function savePrivacy(userId: string, on: boolean) {
	changes++;
	if (on) privateUsers.add(userId);
	else privateUsers.delete(userId);
}

async function refreshConfig() {
	const before = changes;
	let data: Json;
	try {
		data = await statsRequest('GET', '/config');
	}
	catch (error) {
		// Asked every minute: one line per outage is enough. The last known settings stay in effect.
		if (!configFailed) console.warn('[stats] Could not read the settings, trying again every minute:', error.message);
		configFailed = true;
		return;
	}
	configFailed = false;
	if (changes !== before) return;
	guilds = new Map(data.guilds.map((config: GuildConfig) => [config.guildId, config]));
	privateUsers = new Set(data.privateUsers);
}

function noteChannel(channel: import('discord.js').GuildBasedChannel) {
	const everyone = channel.permissionsFor(channel.guild.roles.everyone);
	collector.channel(channel.guildId, channel.id, channel.name, Boolean(everyone?.has(PermissionFlagsBits.ViewChannel)));
}

function onMessage(message: import('discord.js').Message) {
	if (!isOn(message.guildId) || !message.inGuild() || message.author.bot || message.webhookId || message.system) return;
	// Threads count for the channel they belong to.
	const channel = message.channel.isThread() ? message.channel.parent : message.channel;
	if (!channel) return;
	collector.message(message.guildId, channel.id, message.author.id);
	noteChannel(channel);
	const { author, member } = message;
	noteUser(message.guildId, author.id, member?.displayName ?? author.displayName, (member ?? author).displayAvatarURL({ size: 64 }));
}

function noteUser(guildId: string, userId: string, name: string, avatarUrl: string | null) {
	if (!isPrivate(userId)) collector.user(guildId, userId, name, avatarUrl);
}

function voicePresence(guild: Guild): VoicePresence[] {
	const people = guild.voiceStates.cache.filter((state) => state.channelId && !isHub(state.channelId) && !state.member?.user.bot);
	const crowd = new Map<string, number>();
	for (const { channelId } of people.values()) crowd.set(channelId!, (crowd.get(channelId!) ?? 0) + 1);
	return people.map((state) => ({
		userId: state.id,
		channelId: hubOfRoom(state.channelId!) ?? state.channelId!,
		state: (state.mute ? VOICE.muted : 0)
			| (state.deaf ? VOICE.deafened : 0)
			| (crowd.get(state.channelId!) === 1 ? VOICE.alone : 0)
			| (state.channelId === guild.afkChannelId ? VOICE.afk : 0),
	}));
}

function readVoice(guild: Guild) {
	collector.voiceNow(guild.id, voicePresence(guild));
}

function onVoice(oldState: VoiceState, newState: VoiceState) {
	const { guild, member } = newState;
	if (!isOn(guild.id)) return;
	readVoice(guild);
	if (!newState.channelId || oldState.channelId === newState.channelId || member?.user.bot) return;
	if (member) noteUser(guild.id, member.id, member.displayName, member.displayAvatarURL({ size: 64 }));
	const channel = guild.channels.cache.get(hubOfRoom(newState.channelId) ?? newState.channelId);
	if (channel) noteChannel(channel);
}

function readActivities(guild: Guild) {
	for (const presence of guild.presences.cache.values()) {
		if (presence.user?.bot) continue;
		const games = new Set(presence.activities.filter(({ type }) => type === ActivityType.Playing).map(({ name }) => name));
		for (const game of games) if (game) collector.activity(guild.id, game, TICK_MS / 1000);
	}
}

// The size as Discord counts it: exact enough, and needs no privileged intent.
async function readSize(guild: Guild) {
	const fresh = await guild.client.guilds.fetch({ guild: guild.id, withCounts: true, force: true });
	const statuses = presenceIntent && !guild.presences.cache.every((presence) => presence.status === 'offline')
		? { idle: 0, dnd: 0 }
		: {};
	if ('idle' in statuses) {
		for (const { status } of guild.presences.cache.values()) if (status === 'idle' || status === 'dnd') statuses[status]!++;
	}
	collector.members(guild.id, {
		members: fresh.approximateMemberCount ?? undefined,
		online: fresh.approximatePresenceCount ?? undefined,
		...statuses,
	});
}

function watchedGuilds(client: Client) {
	return [...client.guilds.cache.values()].filter((guild) => guild.available && isOn(guild.id));
}

const attempt = (what: string, work: () => unknown) =>
	Promise.resolve().then(work).catch((error: Json) => console.warn(`[stats] ${what} failed:`, error.message));

// Runs job every intervalMs, never twice at the same time: calling it meanwhile waits for the running one.
function every(intervalMs: number, job: () => Promise<unknown>) {
	let running: Promise<unknown> | null = null;
	const run = async () => {
		if (isShuttingDown()) return;
		running ??= job().finally(() => {
			running = null;
		});
		await running;
	};
	setInterval(run, intervalMs).unref();
	return run;
}

function startTracking(client: Client) {
	if (!adminApiEnabled) return;
	const guarded = <T extends unknown[]>(what: string, handler: (...args: T) => unknown) => (...args: T) => {
		attempt(what, () => handler(...args));
	};
	client.on(Events.MessageCreate, guarded('Counting a message', onMessage));
	client.on(Events.VoiceStateUpdate, guarded('Reading voice', onVoice));
	if (membersIntent) {
		client.on(Events.GuildMemberAdd, ({ guild }) => { if (isOn(guild.id)) collector.members(guild.id, { joins: 1 }); });
		client.on(Events.GuildMemberRemove, ({ guild }) => { if (isOn(guild.id)) collector.members(guild.id, { leaves: 1 }); });
	}

	const tick = every(TICK_MS, async () => {
		await refreshConfig();
		for (const guild of watchedGuilds(client)) {
			readVoice(guild);
			if (presenceIntent) readActivities(guild);
		}
		await collector.flush();
	});
	const counters = every(COUNTER_MS, async () => {
		for (const guild of watchedGuilds(client)) {
			await attempt('Reading the member count', () => readSize(guild));
			await attempt('Updating counters', () => updateCounters(guild, guildConfig(guild.id)!));
		}
	});
	every(ROLE_MS, async () => {
		for (const guild of watchedGuilds(client)) {
			if (guildConfig(guild.id)!.roles.length) await attempt('Updating roles', () => updateRoles(guild));
		}
	});
	tick().then(counters);

	onShutdown('stop', () => {
		for (const guild of watchedGuilds(client)) readVoice(guild);
	});
	onShutdown('flush', () => collector.flush());
	return { tick };
}

const api = {
	intents,
	membersIntent,
	presenceIntent,
	startTracking,
	guildConfig,
	isLoaded,
	isPrivate,
	saveConfig,
	dropConfig,
	savePrivacy,
};
module.exports = api;
export type Api = typeof api;
export type { CounterConfig, GuildConfig, RoleConfig };
