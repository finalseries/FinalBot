const {
	ContextMenuCommandBuilder,
	ApplicationCommandType,
	ApplicationIntegrationType,
	InteractionContextType,
	MessageFlags,
}: typeof import('discord.js') = require('discord.js');
const { SUPPORTED_SITES, extractMediaUrls }: import('../../services/media.ts').Api = require('../../services/media.ts');
const { postMediaForInteraction }: import('../../services/mediaPost.ts').Api = require('../../services/mediaPost.ts');

module.exports = {
	// Registered globally so it can be used as a user-installed app (e.g. in DMs with friends).
	global: true,
	data: new ContextMenuCommandBuilder()
		.setName('解析链接')
		.setType(ApplicationCommandType.Message)
		.setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
		.setContexts(
			InteractionContextType.Guild,
			InteractionContextType.BotDM,
			InteractionContextType.PrivateChannel,
		),

	async execute(interaction: import('discord.js').MessageContextMenuCommandInteraction) {
		const urls = extractMediaUrls(interaction.targetMessage.content).slice(0, 3);
		if (!urls.length) {
			await interaction.reply({
				content: `这条消息里没有支持的链接。目前支持：${SUPPORTED_SITES.map((site) => site.name).join('、')}`,
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		await postMediaForInteraction(interaction, urls);
	},
};
