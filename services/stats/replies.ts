import type { Json } from '../types.ts';
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, escapeMarkdown }: typeof import('discord.js') = require('discord.js');
const { adminApiEnabled, statsRequest }: import('../adminApi.ts').Api = require('../adminApi.ts');
const { drawDailyChart }: import('./chart.ts').Api = require('./chart.ts');
const { formatCount }: import('./counters.ts').Api = require('./counters.ts');
const tracker: import('./tracker.ts').Api = require('./tracker.ts');

// What /stats answers.

type Interaction = import('discord.js').ChatInputCommandInteraction;
type GuildInteraction = import('discord.js').ChatInputCommandInteraction<'cached'>;
type Guild = import('discord.js').Guild;

const DEFAULT_DAYS = 14;
const COLOR = 0x338ced;
const DAY_MS = 24 * 60 * 60 * 1000;
const NO_PINGS = { parse: [] };

type TopKind = 'message_users' | 'voice_users' | 'message_channels' | 'voice_channels' | 'activities';
const TOP_KINDS: Record<TopKind, string> = {
	message_users: '讯息最多的人',
	voice_users: '语音最久的人',
	message_channels: '讯息最多的频道',
	voice_channels: '最热闹的语音频道',
	activities: '玩最多的游戏',
};

function formatDuration(seconds: number) {
	if (seconds < 60) return `${Math.round(seconds)} 秒`;
	if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`;
	const hours = seconds / 3600;
	return `${hours < 100 ? Number(hours.toFixed(1)) : formatCount(hours)} 小时`;
}

const formatValue = (kind: TopKind, value: number) => (kind.startsWith('message') ? `${formatCount(value)} 则` : formatDuration(value));

// Compared with the same stretch before, unless counting started after that began.
function formatChange(current: number, previous: number, { since, days }: { since: string; days: number }) {
	if (!previous || Date.parse(since) > Date.now() - 2 * days * DAY_MS) return '';
	const percent = Math.round(((current - previous) / previous) * 100);
	if (!percent) return '\n和前 ' + days + ' 天一样';
	return `\n${percent > 0 ? '▲' : '▼'} ${formatCount(Math.abs(percent))}%（比前 ${days} 天）`;
}

// Why there is nothing to show here, or null.
function unavailable(guildId: string) {
	if (!adminApiEnabled) return '这个 bot 没有接上后台，统计功能没有开启。';
	if (!tracker.isLoaded()) return '统计服务暂时连不上，请稍后再试。';
	if (!tracker.guildConfig(guildId)) return '这个服务器还没有开启统计。有「管理服务器」权限的人可以用 `/stats-admin on` 开启。';
	return null;
}

function isPublic(guild: Guild, channelId: string) {
	return guild.channels.cache.get(channelId)?.permissionsFor(guild.roles.everyone).has(PermissionFlagsBits.ViewChannel) ?? null;
}

// Answers are seen by everyone in the channel, so a hidden channel is never named.
function channelLabel(guild: Guild, row: Json) {
	const visible = isPublic(guild, row.id);
	if (visible === null) return row.public && row.name ? `#${escapeMarkdown(row.name)}（已删除）` : '（已删除的频道）';
	return visible ? `<#${row.id}>` : '（非公开频道）';
}

function rowLabel(guild: Guild, kind: TopKind, row: Json) {
	if (kind === 'activities') return escapeMarkdown(row.name);
	if (kind.endsWith('channels')) return channelLabel(guild, row);
	return row.name ? `**${escapeMarkdown(row.name)}**` : `<@${row.id}>`;
}

const listRows = (guild: Guild, kind: TopKind, rows: Json[]) =>
	rows.map((row, index) => `${index + 1}. ${rowLabel(guild, kind, row)} · ${formatValue(kind, row.value)}`).join('\n');

function readTop(guildId: string, kind: TopKind, days: number, limit: number, scope = '') {
	return statsRequest('GET', `/guilds/${guildId}/top?kind=${kind}&days=${days}&limit=${limit}${scope}`);
}

function overviewEmbed(title: string, data: Json) {
	return new EmbedBuilder()
		.setColor(COLOR)
		.setTitle(title.slice(0, 256))
		.setDescription(`最近 ${data.days} 天 · <t:${Math.floor(Date.parse(data.since) / 1000)}:D> 开始记录`)
		.setImage('attachment://stats.png')
		.setFooter({ text: '图：上为每日讯息数，下为每日语音时数（台北时间）' });
}

const chartFile = (data: Json) => new AttachmentBuilder(drawDailyChart(data.daily), { name: 'stats.png', description: '每日讯息数与语音时数' });

// The web page (web.ts) only opens for people who manage the server, so only they are shown the way.
function webLink({ guildId, memberPermissions }: GuildInteraction) {
	const site = process.env.WEB_PUBLIC_URL?.replace(/\/+$/, '');
	if (!site || !memberPermissions.has(PermissionFlagsBits.ManageGuild)) return [];
	const button = new ButtonBuilder().setLabel('在网页看').setStyle(ButtonStyle.Link).setURL(`${site}/servers/${guildId}`);
	return [new ActionRowBuilder<import('discord.js').ButtonBuilder>().addComponents(button)];
}

async function replyServer(interaction: GuildInteraction, days: number) {
	const { guild } = interaction;
	const data = await statsRequest('GET', `/guilds/${guild.id}/overview?days=${days}`);
	const { members } = data;
	const embed = overviewEmbed(`${guild.name} 的统计`, data).setThumbnail(guild.iconURL({ size: 128 })).addFields(
		{ name: '讯息', value: `${formatCount(data.messages)} 则${formatChange(data.messages, data.previous.messages, data)}`, inline: true },
		{ name: '语音', value: `${formatDuration(data.voiceSeconds)}${formatChange(data.voiceSeconds, data.previous.voiceSeconds, data)}`, inline: true },
		{ name: '活跃的人', value: `${formatCount(data.activeUsers)} 人`, inline: true },
	);
	if (members.count !== null) {
		const change = members.change ? `（${members.change > 0 ? '+' : '−'}${formatCount(Math.abs(members.change))}）` : '';
		embed.addFields({ name: '成员', value: `${formatCount(members.count)} 人${change}`, inline: true });
	}
	if (members.onlineAverage !== null) {
		embed.addFields({ name: '在线', value: `平均 ${formatCount(members.onlineAverage)}\n最多 ${formatCount(members.onlinePeak)}`, inline: true });
	}
	if (members.joins !== null || members.leaves !== null) {
		embed.addFields({ name: '进出', value: `加入 ${formatCount(members.joins ?? 0)}\n离开 ${formatCount(members.leaves ?? 0)}`, inline: true });
	}
	await interaction.editReply({ embeds: [embed], files: [chartFile(data)], components: webLink(interaction), allowedMentions: NO_PINGS });
}

async function replyUser(interaction: GuildInteraction, days: number) {
	const { guild } = interaction;
	const user = interaction.options.getUser('user') ?? interaction.user;
	if (user.bot) return interaction.editReply('bot 不计入统计。');
	if (tracker.isPrivate(user.id)) {
		return interaction.editReply(user.id === interaction.user.id ? '你开启了隐私模式，没有个人统计。用 `/stats privacy enabled:False` 可以恢复。' : '这个人开启了隐私模式，没有个人统计。');
	}
	const scope = `&userId=${user.id}`;
	const [data, texts, voices] = await Promise.all([
		statsRequest('GET', `/guilds/${guild.id}/overview?days=${days}${scope}`),
		readTop(guild.id, 'message_channels', days, 3, scope),
		readTop(guild.id, 'voice_channels', days, 3, scope),
	]);
	const member = interaction.options.getMember('user') ?? (user.id === interaction.user.id ? interaction.member : null);
	const rank = (place: number | null) => (place ? `\n第 ${formatCount(place)} 名` : '');
	const embed = overviewEmbed(`${member?.displayName ?? user.displayName} 的统计`, data)
		.setThumbnail((member ?? user).displayAvatarURL({ size: 128 }))
		.addFields(
			{ name: '讯息', value: `${formatCount(data.messages)} 则${rank(data.ranks.messages)}${formatChange(data.messages, data.previous.messages, data)}`, inline: true },
			{ name: '语音', value: `${formatDuration(data.voiceSeconds)}${rank(data.ranks.voice)}${formatChange(data.voiceSeconds, data.previous.voiceSeconds, data)}`, inline: true },
		);
	if (texts.length) embed.addFields({ name: '最常聊天的频道', value: listRows(guild, 'message_channels', texts) });
	if (voices.length) embed.addFields({ name: '最常待的语音频道', value: listRows(guild, 'voice_channels', voices) });
	return interaction.editReply({ embeds: [embed], files: [chartFile(data)], allowedMentions: NO_PINGS });
}

function pickedChannel(interaction: GuildInteraction) {
	const picked = interaction.options.getChannel('channel') ?? interaction.channel;
	return picked?.isThread() ? picked.parent : picked;
}

async function replyChannel(interaction: GuildInteraction, days: number) {
	const { guild } = interaction;
	const channel = pickedChannel(interaction);
	if (!channel || !channel.permissionsFor(interaction.member).has(PermissionFlagsBits.ViewChannel)) return interaction.editReply('你看不到这个频道，不能查它的统计。');
	const scope = `&channelId=${channel.id}`;
	const [data, talkers, speakers] = await Promise.all([
		statsRequest('GET', `/guilds/${guild.id}/overview?days=${days}${scope}`),
		readTop(guild.id, 'message_users', days, 5, scope),
		readTop(guild.id, 'voice_users', days, 5, scope),
	]);
	const embed = overviewEmbed(`#${channel.name} 的统计`, data).addFields(
		{ name: '讯息', value: `${formatCount(data.messages)} 则${formatChange(data.messages, data.previous.messages, data)}`, inline: true },
		{ name: '语音', value: `${formatDuration(data.voiceSeconds)}${formatChange(data.voiceSeconds, data.previous.voiceSeconds, data)}`, inline: true },
		{ name: '活跃的人', value: `${formatCount(data.activeUsers)} 人`, inline: true },
	);
	if (talkers.length) embed.addFields({ name: TOP_KINDS.message_users, value: listRows(guild, 'message_users', talkers), inline: true });
	if (speakers.length) embed.addFields({ name: TOP_KINDS.voice_users, value: listRows(guild, 'voice_users', speakers), inline: true });
	return interaction.editReply({ embeds: [embed], files: [chartFile(data)], allowedMentions: NO_PINGS });
}

async function replyTop(interaction: GuildInteraction, days: number) {
	const { guild } = interaction;
	const picked = interaction.options.getString('type') as TopKind | null;
	const kinds: TopKind[] = picked ? [picked] : ['message_users', 'voice_users', 'message_channels', 'voice_channels'];
	const lists = await Promise.all(kinds.map((kind) => readTop(guild.id, kind, days, picked ? 20 : 5)));
	const embed = new EmbedBuilder().setColor(COLOR).setTitle(`${guild.name} 的排行`.slice(0, 256)).setFooter({ text: `最近 ${days} 天` });
	if (picked) {
		const none = picked === 'activities' && !tracker.presenceIntent ? '这个 bot 没有开启游戏统计。' : '这段时间没有资料。';
		embed.setDescription(`**${TOP_KINDS[picked]}**\n${listRows(guild, picked, lists[0]) || none}`.slice(0, 4096));
	}
	else {
		kinds.forEach((kind, index) => embed.addFields({ name: TOP_KINDS[kind], value: (listRows(guild, kind, lists[index]) || '没有资料').slice(0, 1024), inline: true }));
	}
	await interaction.editReply({ embeds: [embed], allowedMentions: NO_PINGS });
}

async function replyPrivacy(interaction: Interaction) {
	const enabled = interaction.options.getBoolean('enabled', true);
	// Merging a long history can take a while.
	await statsRequest('PUT', `/users/${interaction.user.id}/privacy`, { private: enabled }, 60000);
	tracker.savePrivacy(interaction.user.id, enabled);
	await interaction.editReply(enabled
		? '已开启隐私模式，在所有服务器生效：过去和以后的讯息数、语音时间只算进服务器总数，不再和你有关，也不会出现在排行里。活跃身分组会因此收回。已经合并的资料无法还原。'
		: '已关闭隐私模式，从现在起重新记录你的个人统计。');
}

async function executeStats(interaction: Interaction) {
	const command = interaction.options.getSubcommand();
	if (!interaction.inCachedGuild()) return;
	if (command === 'privacy') {
		if (!adminApiEnabled) return interaction.reply({ content: unavailable(interaction.guildId)!, flags: MessageFlags.Ephemeral });
		await interaction.deferReply({ flags: MessageFlags.Ephemeral });
		return replyPrivacy(interaction);
	}
	const problem = unavailable(interaction.guildId);
	if (problem) return interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });

	const channel = command === 'channel' ? pickedChannel(interaction) : null;
	const hidden = command === 'channel' && !(channel && isPublic(interaction.guild, channel.id));
	await interaction.deferReply(hidden ? { flags: MessageFlags.Ephemeral } : {});
	const days = interaction.options.getInteger('days') ?? DEFAULT_DAYS;
	const replies: Record<string, (interaction: GuildInteraction, days: number) => Promise<unknown>> = {
		server: replyServer, user: replyUser, channel: replyChannel, top: replyTop,
	};
	return replies[command](interaction, days);
}

const api = { executeStats, unavailable, formatChange, formatDuration, TOP_KINDS };
module.exports = api;
export type Api = typeof api;
