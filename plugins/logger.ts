const {
	ApplicationIntegrationType,
	ChannelType,
	InteractionContextType,
	PermissionFlagsBits,
	SlashCommandBuilder,
}: typeof import('discord.js') = require('discord.js');
const { executeLogger }: import('../services/serverLog/admin.ts').Api = require('../services/serverLog/admin.ts');
const { CATEGORIES }: import('../services/serverLog/store.ts').Api = require('../services/serverLog/store.ts');
const { intents, partials, startServerLog }: import('../services/serverLog/tracker.ts').Api = require('../services/serverLog/tracker.ts');

const category = (option: import('discord.js').SlashCommandStringOption) => option.setName('category').setDescription('哪一类（默认全部）')
	.addChoices(Object.entries(CATEGORIES).map(([value, name]) => ({ name, value })));
const ignored = (option: import('discord.js').SlashCommandChannelOption) => option.setName('channel').setDescription('频道或分类').setRequired(true);

const logger = new SlashCommandBuilder()
	.setName('logger')
	.setDescription('服务器日志：把讯息删改、成员进出、管理操作等发到一个频道')
	.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
	.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
	.setContexts(InteractionContextType.Guild)
	.addSubcommand((sub) => sub.setName('on').setDescription('开启，或改成发到别的频道')
		.addChannelOption((option) => option.setName('channel').setDescription('日志发到哪里（默认目前频道）').addChannelTypes(ChannelType.GuildText))
		.addStringOption(category))
	.addSubcommand((sub) => sub.setName('off').setDescription('停止记录').addStringOption(category))
	.addSubcommand((sub) => sub.setName('status').setDescription('查看目前的设定'))
	.addSubcommandGroup((group) => group.setName('ignore').setDescription('不记录某些频道的讯息和语音')
		.addSubcommand((sub) => sub.setName('add').setDescription('不记录这个频道').addChannelOption(ignored))
		.addSubcommand((sub) => sub.setName('remove').setDescription('重新记录这个频道').addChannelOption(ignored)));

module.exports = {
	id: 'logger',
	// Global so it works in every server the bot is in; server-only.
	commands: [{ global: true, data: logger, execute: (interaction) => executeLogger(interaction as import('discord.js').ChatInputCommandInteraction<'cached'>) }],
	intents,
	partials,
	onReady: (client) => startServerLog(client),
} satisfies BotPlugin;
