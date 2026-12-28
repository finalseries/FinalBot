import type { Json } from '../types.ts';
const { ActivityType, Events, GatewayIntentBits, PermissionFlagsBits }: typeof import('discord.js') = require('discord.js');
const { isShuttingDown, onShutdown }: import('../lifecycle.ts').Api = require('../lifecycle.ts');
const { hubOfRoom, isHub }: import('../voiceHubs.ts').Api = require('../voiceHubs.ts');
const { createCollector, VOICE }: import('./collector.ts').Api = require('./collector.ts');
const { updateCounters }: import('./counters.ts').Api = require('./counters.ts');
const { updateRoles }: import('./roles.ts').Api = require('./roles.ts');
const { getStore }: import('./store.ts').Api = require('./store.ts');
import type { VoicePresence } from './collector.ts';

type Client = import('discord.js').Client;
type Guild = import('discord.js').Guild;
type VoiceState = import('discord.js').VoiceState;

// Watches the servers that turned statistics on (/stats-admin on). What it counts, and each server's
// settings, are in store.ts.

const TICK_MS = 60 * 1000;
// Discord lets a channel be renamed twice in 10 minutes.
const COUNTER_MS = 10 * TICK_MS;
const ROLE_MS = 30 * TICK_MS;

// Privileged intents: they must also be switched on in the Developer Portal, or the login fails.
const membersIntent = process.env.STATS_MEMBERS_INTENT === 'true';
const presenceIntent = process.env.STATS_PRESENCE_INTENT === 'true';
const intents = [
	GatewayIntentBits.GuildMessages,
	GatewayIntentBits.GuildVoiceStates,
	...(membersIntent ? [GatewayIntentBits.GuildMembers] : []),
	...(presenceIntent ? [GatewayIntentBits.GuildPresences] : []),
];

const collector = createCollector({ save: (batch) => getStore().add(batch) });

const isOn = (guildId: string | null | undefined): guildId is string => Boolean(guildId && getStore().isEnabled(guildId));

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
	collector.user(message.guildId, author.id, member?.displayName ?? author.displayName, (member ?? author).displayAvatarURL({ size: 64 }));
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
	if (member) collector.user(guild.id, member.id, member.displayName, member.displayAvatarURL({ size: 64 }));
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

const attempt = (what: string, work: () => unknown) =>
	Promise.resolve().then(work).catch((error: Json) => console.warn(`[stats] ${what} failed:`, error.message));

// Runs job every intervalMs, never twice at the same time: calling it meanwhile waits for the running one.
function every(intervalMs: number, job: () => Promise<unknown>) {
	let running: Promise<unknown> | null = null;
	const run = async () => {
		if (isShuttingDown()) return;
		running ??= attempt('Running a scheduled check', job).finally(() => {
			running = null;
		});
		await running;
	};
	setInterval(run, intervalMs).unref();
	return run;
}

function startTracking(client: Client) {
	const guarded = <T extends unknown[]>(what: string, handler: (...args: T) => unknown) => (...args: T) => {
		attempt(what, () => handler(...args));
	};
	const forWatched = async (what: string, work: (guild: Guild) => unknown) => {
		for (const guild of client.guilds.cache.values()) {
			if (!guild.available) continue;
			await attempt(what, () => isOn(guild.id) && work(guild));
		}
	};
	client.on(Events.MessageCreate, guarded('Counting a message', onMessage));
	client.on(Events.VoiceStateUpdate, guarded('Reading voice', onVoice));
	if (membersIntent) {
		client.on(Events.GuildMemberAdd, guarded('Counting joins', ({ guild }: { guild: Guild }) => {
			if (isOn(guild.id)) collector.members(guild.id, { joins: 1 });
		}));
		client.on(Events.GuildMemberRemove, guarded('Counting departures', ({ guild }: { guild: Guild }) => {
			if (isOn(guild.id)) collector.members(guild.id, { leaves: 1 });
		}));
	}

	// Listing IDs costs more than it saves when most servers participate. Keep only
	// the last count to choose the cheaper walk, and check each server live either way.
	let sampled = 0;
	const tick = every(TICK_MS, async () => {
		const what = 'Reading voice and activities';
		const previous = sampled;
		sampled = 0;
		const sample = (guild: Guild) => {
			sampled++;
			readVoice(guild);
			if (presenceIntent) readActivities(guild);
		};
		try {
			if (previous > client.guilds.cache.size / 2) {
				await forWatched(what, sample);
				return;
			}
			for (const id of getStore().enabledGuilds()) {
				await attempt(what, () => {
					const guild = client.guilds.cache.get(id);
					if (guild?.available && isOn(id)) sample(guild);
				});
			}
		}
		finally {
			await attempt('Storing the numbers', collector.flush);
		}
	});
	const counters = every(COUNTER_MS, () => forWatched('Updating counters', async (guild) => {
		await attempt('Reading the member count', () => readSize(guild));
		await updateCounters(guild, getStore().guildConfig(guild.id)!);
	}));
	every(ROLE_MS, () => forWatched('Updating roles', async (guild) => {
		if (getStore().guildConfig(guild.id)!.roles.length) await updateRoles(guild);
	}));
	tick().then(counters);

	onShutdown('stop', () => forWatched('Reading voice', readVoice));
	onShutdown('flush', () => collector.flush());
	return { tick };
}

const api = {
	intents,
	membersIntent,
	presenceIntent,
	startTracking,
	setPrivate(userId: string, enabled: boolean) {
		const store = getStore();
		if (!enabled && store.isPrivate(userId)) collector.flushBeforePublic(userId);
		store.setPrivate(userId, enabled);
	},
	forget: collector.forget,
};
module.exports = api;
export type Api = typeof api;
