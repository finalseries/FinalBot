const { REST }: typeof import('discord.js') = require('discord.js');
const { collectCommands }: import('./host/collectCommands.ts').Api = require('./host/collectCommands.ts');
const { registerCommands }: import('./host/registerCommands.ts').Api = require('./host/registerCommands.ts');

// Registers the slash commands by hand. The bot also does it when it starts with changed definitions.
const { TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!TOKEN || !CLIENT_ID || !GUILD_ID) {
	console.error('TOKEN, CLIENT_ID and GUILD_ID must be set.');
	process.exit(1);
}

registerCommands({
	rest: new REST().setToken(TOKEN),
	clientId: CLIENT_ID,
	guildId: GUILD_ID,
	commands: collectCommands().commands,
}).catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
