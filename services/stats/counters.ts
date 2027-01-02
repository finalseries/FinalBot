const { ChannelType, PermissionFlagsBits }: typeof import('discord.js') = require('discord.js');
const { getStore }: import('./store.ts').Api = require('./store.ts');
import type { CounterConfig, GuildConfig } from './store.ts';

// Counter channels: voice channels nobody can join, whose name shows a number. (Also gives the
// numbers of /stats their form.)

type Guild = import('discord.js').Guild;

const COUNTER_KINDS: Record<string, { label: string; template: string; stat?: 'messages' | 'voiceSeconds' }> = {
	members: { label: '成员数', template: '成员：{count}' },
	online: { label: '在线人数', template: '在线：{count}' },
	voice: { label: '正在语音的人数', template: '语音中：{count}' },
	messages: { label: '讯息数（最近几天）', template: '讯息：{count}', stat: 'messages' },
	voice_hours: { label: '语音时数（最近几天）', template: '语音：{count} 小时', stat: 'voiceSeconds' },
};

const formatCount = (value: number) => Math.round(value).toLocaleString('en-US');

async function counterValue(guild: Guild, { kind, days }: Pick<CounterConfig, 'kind' | 'days'>, totals?: Map<string, number>): Promise<number | null> {
	const stat = COUNTER_KINDS[kind]?.stat;
	if (stat) {
		const value = getStore().counterTotal(guild.id, stat, days, totals);
		return stat === 'voiceSeconds' ? value / 3600 : value;
	}
	if (kind === 'voice') return guild.voiceStates.cache.filter((state) => state.channelId && !state.member?.user.bot).size;
	if (guild.approximateMemberCount === null) await guild.client.guilds.fetch({ guild: guild.id, withCounts: true, force: true });
	return kind === 'online' ? guild.approximatePresenceCount : guild.approximateMemberCount;
}

async function counterName(guild: Guild, counter: Pick<CounterConfig, 'kind' | 'days' | 'template'>, totals?: Map<string, number>) {
	const value = await counterValue(guild, counter, totals);
	return value === null ? null : counter.template.replaceAll('{count}', formatCount(value)).slice(0, 100);
}

async function createCounter(guild: Guild, counter: Omit<CounterConfig, 'channelId'>) {
	const channel = await guild.channels.create({
		name: await counterName(guild, counter) ?? counter.template.replaceAll('{count}', '…'),
		type: ChannelType.GuildVoice,
		position: 0,
		permissionOverwrites: [
			{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] },
			// Renaming a voice channel takes Connect too.
			{ id: guild.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
		],
	});
	try {
		getStore().addCounter(guild.id, { channelId: channel.id, ...counter });
	}
	catch (error) {
		// Not remembered: the channel would never be updated.
		await channel.delete().catch(() => null);
		throw error;
	}
}

async function updateCounters(guild: Guild, config: GuildConfig) {
	const totals = new Map<string, number>();
	for (const counter of config.counters) {
		const channel = guild.channels.cache.get(counter.channelId);
		if (!channel) {
			// Deleting the channel is how a counter is removed.
			getStore().removeCounter(counter.channelId);
			continue;
		}
		try {
			const name = await counterName(guild, counter, totals);
			if (name && name !== channel.name) await channel.setName(name);
		}
		catch (error) {
			console.warn(`[stats] Could not update the counter "${channel.name}":`, error.message);
		}
	}
}

const api = { COUNTER_KINDS, createCounter, formatCount, updateCounters };
module.exports = api;
export type Api = typeof api;
