import type { Json } from './services/types.ts';
const { REST, Routes }: typeof import('discord.js') = require('discord.js');
const { collectCommands }: import('./host/collectCommands.ts').Api = require('./host/collectCommands.ts');
const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID;

// Commands marked `global: true` (user-installable ones like /x) are registered globally;
// everything else (e.g. /portfolio) stays in GUILD_ID only so other servers never see it.
const guildCommands: unknown[] = [];
const globalCommands: unknown[] = [];
const { commands } = collectCommands();
for (const command of commands) {
	(command.global === true ? globalCommands : guildCommands).push(command.data.toJSON());
}

// Construct and prepare an instance of the REST module
const rest = new REST().setToken(process.env.TOKEN!);

// and deploy your commands!
(async () => {
	try {
		// The put method fully replaces each scope with the current set
		const guildData: Json = await rest.put(Routes.applicationGuildCommands(clientId!, guildId!), {
			body: guildCommands,
		});
		console.log(`Reloaded ${guildData.length} guild commands: ${guildData.map((c: Json) => c.name).join(', ')}`);

		const globalData: Json = await rest.put(Routes.applicationCommands(clientId!), {
			body: globalCommands,
		});
		console.log(`Reloaded ${globalData.length} global commands: ${globalData.map((c: Json) => c.name).join(', ')}`);
	}
	catch (error) {
		// And of course, make sure you catch and log any errors!
		console.error(error);
	}
})();
