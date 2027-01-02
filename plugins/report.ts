const { getFeature, BUTTON_ID, MODAL_PREFIX }: import('../services/botReport.ts').Api = require('../services/botReport.ts');
const { createLogger }: import('../services/logger.ts').Api = require('../services/logger.ts');

const log = createLogger('report');

module.exports = {
	id: 'report',
	interactions: [
		{
			match: (interaction) => interaction.isButton() && interaction.customId === BUTTON_ID,
			handle: (interaction) => getFeature().handleButton(interaction as import('discord.js').ButtonInteraction),
			onError: (error: Error) => log.warn('Report button failed:', error.message),
		},
		{
			match: (interaction) => interaction.isModalSubmit() && interaction.customId.startsWith(MODAL_PREFIX),
			handle: (interaction) => getFeature().handleModalSubmit(interaction as import('discord.js').ModalSubmitInteraction),
			onError: (error: Error) => log.warn('Report form failed:', error.message),
		},
	],
	onReady() {
		if (getFeature().config.enabled) {
			log.info('Bot problem reports are enabled.');
			getFeature()
				.redeliverPending()
				.then((sent: number) => sent && log.info(`Sent ${sent} bot problem report(s) that had not been delivered.`))
				.catch((error: Error) => log.warn('Re-sending pending reports failed:', error.message));
		}
	},
} satisfies BotPlugin;
