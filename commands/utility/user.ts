const { SlashCommandBuilder }: typeof import('discord.js') = require('discord.js');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('user')
		.setDescription('Provides information about the user.'),
	async execute(interaction: import('discord.js').ChatInputCommandInteraction) {
		await interaction.reply(
			`This command was run by ${interaction.user.username}, who joined on ${(interaction.member as import('discord.js').GuildMember).joinedAt}.`,
		);
	},
};
