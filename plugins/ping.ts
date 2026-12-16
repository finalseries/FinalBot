const { SlashCommandBuilder }: typeof import('discord.js') = require('discord.js');

module.exports = {
	id: 'ping',
	commands: [{
		data: new SlashCommandBuilder().setName('ping').setDescription('Replies with Pong!'),
		async execute(interaction) {
			await interaction.reply('Pong!');
		},
	}],
} satisfies BotPlugin;
