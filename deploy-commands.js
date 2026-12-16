const { REST, Routes } = require('discord.js');
const { collectCommands } = require('./host/collectCommands.ts');
const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID;

// Commands marked `global: true` (user-installable ones like /x) are registered globally;
// everything else (e.g. /portfolio) stays in GUILD_ID only so other servers never see it.
const guildCommands = [];
const globalCommands = [];
const { commands } = collectCommands();
for (const command of commands) {
	(command.global === true ? globalCommands : guildCommands).push(command.data.toJSON());
}

// Construct and prepare an instance of the REST module
const rest = new REST().setToken(process.env.TOKEN);

// and deploy your commands!
(async () => {
	try {
		// The put method fully replaces each scope with the current set
		const guildData = await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
			body: guildCommands,
		});
		console.log(`Reloaded ${guildData.length} guild commands: ${guildData.map((c) => c.name).join(', ')}`);

		const globalData = await rest.put(Routes.applicationCommands(clientId), {
			body: globalCommands,
		});
		console.log(`Reloaded ${globalData.length} global commands: ${globalData.map((c) => c.name).join(', ')}`);
	}
	catch (error) {
		// And of course, make sure you catch and log any errors!
		console.error(error);
	}
})();
