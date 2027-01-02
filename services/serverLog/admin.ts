const { ChannelType, MessageFlags, PermissionFlagsBits }: typeof import('discord.js') = require('discord.js');
const { missingToPost }: import('./permissions.ts').Api = require('./permissions.ts');
const { ALL_CATEGORIES, CATEGORIES, getStore, keepPhrase }: import('./store.ts').Api = require('./store.ts');
const { readsContent, seesMembers }: import('./tracker.ts').Api = require('./tracker.ts');
import type { Category } from './store.ts';

// What /logger does. Every answer is only for whoever asked.

type GuildInteraction = import('discord.js').ChatInputCommandInteraction<'cached'>;

// What can't be logged with the permissions and intents the bot has now.
function gaps({ client, guild }: GuildInteraction) {
	return [
		!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog) && '⚠️ bot 没有「查看审核日志」权限：管理、服务器变更、昵称和身分组变更都记不到，也不知道讯息是谁删的。',
		!readsContent(client) && '⚠️ 这个 bot 没有开启读取讯息内容：看得到讯息被删，看不到原文，也不记编辑。',
		!seesMembers(client) && '⚠️ 这个 bot 没有开启成员事件：不记加入、离开和改名。',
	].filter((gap) => gap !== false);
}

// The web page's settings; only there when whoever runs the bot set the page up.
const site = process.env.WEB_PUBLIC_URL?.replace(/\/+$/, '');
const page = (guildId: string) => `<${site}/servers/${guildId}/log/settings>`;

function chosen(interaction: GuildInteraction) {
	const category = interaction.options.getString('category') as Category | null;
	return category ? [category] : ALL_CATEGORIES;
}

const names = (categories: Category[]) => categories.map((category) => CATEGORIES[category]).join('、');

function turnOn(interaction: GuildInteraction) {
	const { guild } = interaction;
	const channel = (interaction.options.getChannel('channel') ?? interaction.channel) as import('discord.js').GuildBasedChannel | null;
	if (channel?.type !== ChannelType.GuildText) return '请用 channel 选一个文字频道。';
	const missing = missingToPost(channel.permissionsFor(guild.members.me!).bitfield);
	if (missing.length) return `没有开启：bot 在 <#${channel.id}> 缺少权限：${missing.join('、')}。`;
	const categories = chosen(interaction);
	getStore().setChannel(guild.id, categories, channel.id);
	const keepDays = getStore().keepDays(guild.id);
	return [
		`已开启，${names(categories)}的日志会发到 <#${channel.id}>。`,
		// It includes what people deleted: say so.
		...(site && keepDays ? [`记录（包括被删讯息的原文）会${keepPhrase(keepDays)}，拥有者和管理员可以在网页搜索或改保存时间：${page(guild.id)}`] : []),
		...(channel.permissionsFor(guild.roles.everyone).has(PermissionFlagsBits.ViewChannel)
			? ['⚠️ 所有人都看得到这个频道。日志里会有被删的讯息，包括非公开频道的，建议改成只有管理员看得到，或用 `/logger ignore add` 排除频道。']
			: []),
		...gaps(interaction),
	].join('\n');
}

function turnOff(interaction: GuildInteraction) {
	const categories = chosen(interaction);
	getStore().setChannel(interaction.guildId, categories, null);
	return `已停止记录${names(categories)}。发过的日志还在频道里。`;
}

function setIgnored(interaction: GuildInteraction, ignore: boolean) {
	const { id } = interaction.options.getChannel('channel', true);
	getStore().setIgnored(interaction.guildId, id, ignore);
	return ignore ? `不再记录 <#${id}>（包括底下的频道和讨论串）的讯息和语音。` : `<#${id}> 的讯息和语音会照常记录。`;
}

function describe(interaction: GuildInteraction) {
	const { channels, ignored, keepDays } = getStore().guildLog(interaction.guildId);
	return [
		...ALL_CATEGORIES.map((category) => `**${CATEGORIES[category]}**：${channels[category] ? `<#${channels[category]}>` : '没有开启'}`),
		`**不记录的频道**：${ignored.map((id) => `<#${id}>`).join(' ') || '没有'}`,
		...(site ? [`**网页上的记录**：${keepPhrase(keepDays)}`, `在网页设定：${page(interaction.guildId)}`] : []),
		...gaps(interaction),
	].join('\n');
}

async function executeLogger(interaction: GuildInteraction) {
	const command = interaction.options.getSubcommand();
	const inGroup = interaction.options.getSubcommandGroup(false) === 'ignore';
	const answer = inGroup ? setIgnored(interaction, command === 'add')
		: command === 'on' ? turnOn(interaction)
			: command === 'off' ? turnOff(interaction)
				: describe(interaction);
	await interaction.reply({ content: answer.slice(0, 2000), flags: MessageFlags.Ephemeral });
}

const api = { executeLogger };
module.exports = api;
export type Api = typeof api;
