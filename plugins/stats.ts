const {
	ApplicationIntegrationType,
	ChannelType,
	InteractionContextType,
	PermissionFlagsBits,
	SlashCommandBuilder,
}: typeof import('discord.js') = require('discord.js');
const { executeStatsAdmin }: import('../services/stats/admin.ts').Api = require('../services/stats/admin.ts');
const { COUNTER_KINDS }: import('../services/stats/counters.ts').Api = require('../services/stats/counters.ts');
const { TOP_KINDS, executeStats }: import('../services/stats/replies.ts').Api = require('../services/stats/replies.ts');
const { intents, startTracking }: import('../services/stats/tracker.ts').Api = require('../services/stats/tracker.ts');

type IntegerOption = import('discord.js').SlashCommandIntegerOption;
type BooleanOption = import('discord.js').SlashCommandBooleanOption;
type ChannelOption = import('discord.js').SlashCommandChannelOption;

// Whatever people can write or talk in. Threads count for their channel.
const COUNTED_CHANNELS = [
	ChannelType.GuildText,
	ChannelType.GuildAnnouncement,
	ChannelType.GuildVoice,
	ChannelType.GuildStageVoice,
	ChannelType.GuildForum,
	ChannelType.GuildMedia,
] as const;

const days = (option: IntegerOption) =>
	option.setName('days').setDescription('最近几天，包含今天（默认 14）').addChoices([1, 7, 14, 30, 90, 180, 365].map((value) => ({ name: `${value} 天`, value })));
const ruleDays = (option: IntegerOption) => option.setName('days').setDescription('算最近几天，包含今天（默认 7）').setMinValue(1).setMaxValue(365);
const channel = (option: ChannelOption) => option.setName('channel').setDescription('频道').addChannelTypes(...COUNTED_CHANNELS);
const keyName = (option: import('discord.js').SlashCommandStringOption) => option.setName('name').setDescription('密钥的名称，例如用在哪里').setRequired(true).setMaxLength(40);
const counted = (name: string, what: string) => (option: BooleanOption) => option.setName(name).setDescription(`${what}的时间要不要算`);

const stats = new SlashCommandBuilder()
	.setName('stats')
	.setDescription('服务器统计：讯息、语音、成员')
	.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
	.setContexts(InteractionContextType.Guild)
	.addSubcommand((sub) => sub.setName('server').setDescription('整个服务器的统计').addIntegerOption(days))
	.addSubcommand((sub) => sub.setName('user').setDescription('自己或某个人的统计')
		.addUserOption((option) => option.setName('user').setDescription('要看谁（默认自己）'))
		.addIntegerOption(days))
	.addSubcommand((sub) => sub.setName('channel').setDescription('某个频道的统计')
		.addChannelOption((option) => channel(option).setDescription('要看哪个频道（默认目前频道）'))
		.addIntegerOption(days))
	.addSubcommand((sub) => sub.setName('top').setDescription('排行榜')
		.addStringOption((option) => option.setName('type').setDescription('哪一种排行（默认全部，各列 5 名）')
			.addChoices(Object.entries(TOP_KINDS).map(([value, name]) => ({ name, value }))))
		.addIntegerOption(days))
	.addSubcommand((sub) => sub.setName('privacy').setDescription('隐私模式：不留下你的个人统计，在所有服务器生效')
		.addBooleanOption((option) => option.setName('enabled').setDescription('开启后，过去的资料会并入总数，无法还原').setRequired(true)));

const statsAdmin = new SlashCommandBuilder()
	.setName('stats-admin')
	.setDescription('设定服务器统计')
	.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
	.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
	.setContexts(InteractionContextType.Guild)
	.addSubcommand((sub) => sub.setName('on').setDescription('开启统计'))
	.addSubcommand((sub) => sub.setName('off').setDescription('停止记录，保留旧资料'))
	.addSubcommand((sub) => sub.setName('status').setDescription('查看目前的设定'))
	.addSubcommand((sub) => sub.setName('delete').setDescription('删除这个服务器的全部统计和设定，无法还原')
		.addStringOption((option) => option.setName('confirm').setDescription('输入服务器名称确认').setRequired(true)))
	.addSubcommand((sub) => sub.setName('voice').setDescription('哪些语音时间要算，对过去的资料也生效')
		.addBooleanOption(counted('muted', '静音'))
		.addBooleanOption(counted('deafened', '拒听'))
		.addBooleanOption(counted('alone', '频道里只有自己'))
		.addBooleanOption(counted('afk', '在 AFK 频道')))
	.addSubcommandGroup((group) => group.setName('ignore').setDescription('不计入的频道，对过去的资料也生效')
		.addSubcommand((sub) => sub.setName('add').setDescription('不计入这个频道').addChannelOption((option) => channel(option).setRequired(true)))
		.addSubcommand((sub) => sub.setName('remove').setDescription('重新计入这个频道').addChannelOption((option) => channel(option).setRequired(true))))
	.addSubcommand((sub) => sub.setName('counter').setDescription('建立一个用名称显示数字的频道；删除频道就会取消')
		.addStringOption((option) => option.setName('type').setDescription('显示什么').setRequired(true)
			.addChoices(Object.entries(COUNTER_KINDS).map(([value, { label }]) => ({ name: label, value }))))
		.addStringOption((option) => option.setName('name').setDescription('频道名称，{count} 会换成数字').setMaxLength(80))
		.addIntegerOption(ruleDays))
	.addSubcommandGroup((group) => group.setName('api-key').setDescription('让你的网站或程式读取这个服务器统计的密钥')
		.addSubcommand((sub) => sub.setName('create').setDescription('产生一把密钥，只显示一次').addStringOption(keyName))
		.addSubcommand((sub) => sub.setName('list').setDescription('有哪些密钥'))
		.addSubcommand((sub) => sub.setName('remove').setDescription('让一把密钥马上失效').addStringOption(keyName)))
	.addSubcommandGroup((group) => group.setName('role').setDescription('自动发给活跃成员的身分组')
		.addSubcommand((sub) => sub.setName('add').setDescription('设定一个身分组的条件，已设定的会覆盖')
			.addRoleOption((option) => option.setName('role').setDescription('身分组').setRequired(true))
			.addStringOption((option) => option.setName('type').setDescription('看什么').setRequired(true)
				.addChoices({ name: '讯息数', value: 'messages' }, { name: '语音分钟数', value: 'voice_minutes' }))
			.addIntegerOption((option) => option.setName('amount').setDescription('至少多少').setRequired(true).setMinValue(1).setMaxValue(10_000_000))
			.addIntegerOption(ruleDays)
			.addBooleanOption((option) => option.setName('permanent').setDescription('得到后不收回（默认会收回）')))
		.addSubcommand((sub) => sub.setName('remove').setDescription('不再自动发放这个身分组')
			.addRoleOption((option) => option.setName('role').setDescription('身分组').setRequired(true))));

module.exports = {
	id: 'stats',
	// Global so they work in every server the bot is in; server-only.
	commands: [
		{ global: true, data: stats, execute: (interaction) => executeStats(interaction as import('discord.js').ChatInputCommandInteraction) },
		{ global: true, data: statsAdmin, execute: (interaction) => executeStatsAdmin(interaction as import('discord.js').ChatInputCommandInteraction) },
	],
	intents,
	onReady: startTracking,
} satisfies BotPlugin;
