const {
	SlashCommandBuilder,
	ApplicationIntegrationType,
	InteractionContextType,
	MessageFlags,
}: typeof import('discord.js') = require('discord.js');
const { SUPPORTED_SITES, extractMediaUrls }: import('../../services/media.ts').Api = require('../../services/media.ts');
const { postMediaForInteraction }: import('../../services/mediaPost.ts').Api = require('../../services/mediaPost.ts');

module.exports = {
	// Registered globally so it can be used as a user-installed app (e.g. in DMs with friends).
	global: true,
	data: new SlashCommandBuilder()
		.setName('x')
		.setDescription('解析链接并上传影片')
		.addStringOption((option) =>
			option.setName('url').setDescription('影片链接').setRequired(true),
		)
		.setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
		.setContexts(
			InteractionContextType.Guild,
			InteractionContextType.BotDM,
			InteractionContextType.PrivateChannel,
		),

	async execute(interaction: import('discord.js').ChatInputCommandInteraction) {
		// Apps share text around the link ("【title-哔哩哔哩】 https://b23.tv/..."), so pick the link out.
		const [url] = extractMediaUrls(interaction.options.getString('url'));
		if (!url) {
			await interaction.reply({
				content: `不支持这个链接。目前支持：${SUPPORTED_SITES.map((site) => site.name).join('、')}`,
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		await postMediaForInteraction(interaction, [url]);
	},
};
