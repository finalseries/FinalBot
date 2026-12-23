const { applicationId }: import('./services/env.ts').Api = require('./services/env.ts');
const { REST }: typeof import('discord.js') = require('discord.js');
const { collectCommands }: import('./host/collectCommands.ts').Api = require('./host/collectCommands.ts');
const { registerCommands }: import('./host/registerCommands.ts').Api = require('./host/registerCommands.ts');

// Registers the slash commands by hand. The bot also does it when it starts with changed definitions.
const { TOKEN, GUILD_ID } = process.env;
if (!TOKEN) {
	console.error('TOKEN must be set (see .env.example).');
	process.exit(1);
}

registerCommands({
	rest: new REST().setToken(TOKEN),
	clientId: applicationId()!,
	guildId: GUILD_ID,
	commands: collectCommands().commands,
}).catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
