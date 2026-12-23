import type { Json } from '../types.ts';
const { MessageFlags, PermissionFlagsBits }: typeof import('discord.js') = require('discord.js');
const { adminApiEnabled, statsRequest }: import('../adminApi.ts').Api = require('../adminApi.ts');
const { VOICE }: import('./collector.ts').Api = require('./collector.ts');
const { COUNTER_KINDS, createCounter, formatCount }: import('./counters.ts').Api = require('./counters.ts');
const { unavailable }: import('./replies.ts').Api = require('./replies.ts');
const { roleProblem }: import('./roles.ts').Api = require('./roles.ts');
const tracker: import('./tracker.ts').Api = require('./tracker.ts');
import type { GuildConfig, RoleConfig } from './tracker.ts';

// What /stats-admin does. Every answer is only for whoever asked.

type GuildInteraction = import('discord.js').ChatInputCommandInteraction<'cached'>;

const VOICE_NAMES = { muted: '静音', deafened: '拒听', alone: '独自一人', afk: '在 AFK 频道' } as const;
type VoiceName = keyof typeof VOICE_NAMES;

const describeRole = ({ roleId, metric, threshold, days, permanent }: RoleConfig) =>
	`<@&${roleId}>：最近 ${days} 天${metric === 'messages' ? `发 ${formatCount(threshold)} 则讯息` : `语音 ${formatCount(threshold)} 分钟`}${permanent ? '，得到后不收回' : ''}`;

function describe(config: GuildConfig) {
	const excluded = (Object.keys(VOICE_NAMES) as VoiceName[]).filter((name) => config.voiceExclude & VOICE[name]).map((name) => VOICE_NAMES[name]);
	const list = (rows: string[]) => (rows.length ? rows.map((row) => `\n- ${row}`).join('') : '没有');
	return [
		`**统计**：${config.enabled ? '记录中' : '已停止（旧资料还在）'}`,
		`**语音不计入**：${excluded.join('、') || '没有'}`,
		`**不计入的频道**：${config.ignoredChannels.map((id) => `<#${id}>`).join(' ') || '没有'}`,
		`**计数频道**：${list(config.counters.map(({ channelId, kind, days }) => `<#${channelId}>（${COUNTER_KINDS[kind].label}${COUNTER_KINDS[kind].stat ? `，${days} 天` : ''}）`))}`,
		`**活跃身分组**：${list(config.roles.map(describeRole))}`,
		`**加入／离开人数**：${tracker.membersIntent ? '记录中' : '这个 bot 没有开启'}`,
		`**游戏与状态**：${tracker.presenceIntent ? '记录中' : '这个 bot 没有开启'}`,
	].join('\n').slice(0, 2000);
}

async function turnOn({ guildId }: GuildInteraction) {
	// The first time, the admin also reads in the voice log.
	tracker.saveConfig(await statsRequest('PUT', `/guilds/${guildId}`, { enabled: true }, 60000));
	return [
		'已开启统计，从现在起记录每个频道的讯息数和语音时间（只有数量，不存讯息内容）；以前的语音记录也会算进来。',
		'- 成员用 `/stats server`、`/stats user`、`/stats top` 查看',
		'- 不想有个人统计的人可以用 `/stats privacy`',
		'- bot 看不到的频道不会计入讯息',
	].join('\n');
}

async function turnOff({ guildId }: GuildInteraction) {
	tracker.saveConfig(await statsRequest('PUT', `/guilds/${guildId}`, { enabled: false }));
	return '已停止记录，计数频道和活跃身分组也停止更新。旧资料还在，用 `/stats-admin on` 可以继续，`/stats-admin delete` 可以全部删除。';
}

async function deleteAll(interaction: GuildInteraction) {
	const { guild } = interaction;
	if (interaction.options.getString('confirm', true).trim() !== guild.name.trim()) return `名称不符，没有删除。请在 confirm 填入服务器名称：${guild.name}`;
	await statsRequest('DELETE', `/guilds/${guild.id}`, undefined, 60000);
	tracker.dropConfig(guild.id);
	return '已删除这个服务器的全部统计和设置，并停止记录。计数频道和已经发出的身分组要自己删。';
}

async function setVoice(interaction: GuildInteraction) {
	let exclude = tracker.guildConfig(interaction.guildId)!.voiceExclude;
	for (const name of Object.keys(VOICE_NAMES) as VoiceName[]) {
		const counted = interaction.options.getBoolean(name);
		if (counted === true) exclude &= ~VOICE[name];
		if (counted === false) exclude |= VOICE[name];
	}
	return describe(tracker.saveConfig(await statsRequest('PUT', `/guilds/${interaction.guildId}`, { voiceExclude: exclude })));
}

async function setIgnored(interaction: GuildInteraction, command: string) {
	const { id } = interaction.options.getChannel('channel', true);
	const others = tracker.guildConfig(interaction.guildId)!.ignoredChannels.filter((channelId) => channelId !== id);
	const ignoredChannels = command === 'add' ? [...others, id] : others;
	return describe(tracker.saveConfig(await statsRequest('PUT', `/guilds/${interaction.guildId}`, { ignoredChannels })));
}

async function addCounter(interaction: GuildInteraction) {
	const { guild, options } = interaction;
	const kind = options.getString('type', true);
	const template = options.getString('name')?.trim() || COUNTER_KINDS[kind].template;
	if (!template.includes('{count}')) return '名称里要有 `{count}`，数字会显示在那里，例如 `成员：{count}`。';
	const me = guild.members.me!.permissions;
	if (!me.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.Connect])) return 'bot 需要「管理频道」和「连接」权限。';
	tracker.saveConfig(await createCounter(guild, { kind, template, days: options.getInteger('days') ?? 7 }));
	return '已建立计数频道，每 10 分钟更新一次。频道可以自己拖动位置；不需要时直接删除频道。';
}

async function addRole(interaction: GuildInteraction) {
	const { guild, member, options } = interaction;
	const role = guild.roles.cache.get(options.getRole('role', true).id)!;
	const problem = roleProblem(role);
	if (problem) return `不能使用 ${role}：${problem}。`;
	// Nobody hands out through the bot what they couldn't hand out themselves.
	const mayGive = guild.ownerId === member.id || (member.permissions.has(PermissionFlagsBits.ManageRoles) && member.roles.highest.comparePositionTo(role) > 0);
	if (!mayGive) return `你要有「管理身分组」权限，而且身分组排在 ${role} 上面，才能设定它。`;
	const rule = {
		metric: options.getString('type', true),
		threshold: options.getInteger('amount', true),
		days: options.getInteger('days') ?? 7,
		permanent: options.getBoolean('permanent') ?? false,
	};
	tracker.saveConfig(await statsRequest('PUT', `/guilds/${guild.id}/roles/${role.id}`, rule));
	return `已设定 ${describeRole({ roleId: role.id, ...rule })}。\n每 30 分钟检查一次；不再达到条件时${rule.permanent ? '也不收回' : '会收回，但只收回 bot 自己发的'}。`;
}

async function removeRole(interaction: GuildInteraction) {
	const role = interaction.options.getRole('role', true);
	const config = tracker.guildConfig(interaction.guildId)!;
	if (!config.roles.some(({ roleId }) => roleId === role.id)) return `${role} 没有设定条件。`;
	await statsRequest('DELETE', `/guilds/${interaction.guildId}/roles/${role.id}`);
	tracker.saveConfig({ ...config, roles: config.roles.filter(({ roleId }) => roleId !== role.id) });
	return `不再自动发放 ${role}。已经有的人会保留。`;
}

const ERRORS: Record<string, string> = {
	tooManyCounters: '一个服务器最多 10 个计数频道。',
	tooManyRoles: '一个服务器最多 10 个活跃身分组。',
};

async function run(interaction: GuildInteraction): Promise<string> {
	const group = interaction.options.getSubcommandGroup();
	const command = interaction.options.getSubcommand();
	if (command === 'on') return turnOn(interaction);
	const problem = unavailable(interaction.guildId);
	if (problem) return problem;
	if (group === 'ignore') return setIgnored(interaction, command);
	if ((group === 'role' || command === 'counter') && !tracker.guildConfig(interaction.guildId)!.enabled) return '统计已停止，请先用 `/stats-admin on` 开启。';
	if (group === 'role') return command === 'add' ? addRole(interaction) : removeRole(interaction);
	if (command === 'off') return turnOff(interaction);
	if (command === 'delete') return deleteAll(interaction);
	if (command === 'voice') return setVoice(interaction);
	if (command === 'counter') return addCounter(interaction);
	return describe(tracker.guildConfig(interaction.guildId)!);
}

async function executeStatsAdmin(interaction: import('discord.js').ChatInputCommandInteraction) {
	if (!interaction.inCachedGuild()) return;
	if (!adminApiEnabled) return interaction.reply({ content: unavailable(interaction.guildId)!, flags: MessageFlags.Ephemeral });
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	const content = await run(interaction).catch((error: Json) => {
		const known = Object.keys(ERRORS).find((code) => error.message.includes(code));
		if (!known) throw error;
		return ERRORS[known];
	});
	return interaction.editReply({ content, allowedMentions: { parse: [] } });
}

const api = { executeStatsAdmin };
module.exports = api;
export type Api = typeof api;
