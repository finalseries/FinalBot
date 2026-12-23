const { ChannelType, PermissionFlagsBits }: typeof import('discord.js') = require('discord.js');
const { statsRequest }: import('../adminApi.ts').Api = require('../adminApi.ts');
import type { CounterConfig, GuildConfig } from './tracker.ts';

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

async function counterValue(guild: Guild, { kind, days }: Pick<CounterConfig, 'kind' | 'days'>): Promise<number | null> {
	const stat = COUNTER_KINDS[kind]?.stat;
	if (stat) {
		const overview = await statsRequest('GET', `/guilds/${guild.id}/overview?days=${days}`);
		return stat === 'voiceSeconds' ? overview.voiceSeconds / 3600 : overview.messages;
	}
	if (kind === 'voice') return guild.voiceStates.cache.filter((state) => state.channelId && !state.member?.user.bot).size;
	if (guild.approximateMemberCount === null) await guild.client.guilds.fetch({ guild: guild.id, withCounts: true, force: true });
	return kind === 'online' ? guild.approximatePresenceCount : guild.approximateMemberCount;
}

async function counterName(guild: Guild, counter: Pick<CounterConfig, 'kind' | 'days' | 'template'>) {
	const value = await counterValue(guild, counter);
	return value === null ? null : counter.template.replaceAll('{count}', formatCount(value)).slice(0, 100);
}

async function createCounter(guild: Guild, counter: Omit<CounterConfig, 'channelId'>): Promise<GuildConfig> {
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
		return await statsRequest('PUT', `/guilds/${guild.id}/counters/${channel.id}`, counter);
	}
	catch (error) {
		// Not remembered by the admin: the channel would never be updated.
		await channel.delete().catch(() => null);
		throw error;
	}
}

async function updateCounters(guild: Guild, config: GuildConfig) {
	for (const counter of config.counters) {
		const channel = guild.channels.cache.get(counter.channelId);
		if (!channel) {
			// Deleting the channel is how a counter is removed.
			await statsRequest('DELETE', `/guilds/${guild.id}/counters/${counter.channelId}`);
			continue;
		}
		try {
			const name = await counterName(guild, counter);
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
