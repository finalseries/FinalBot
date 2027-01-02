const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const { createHost }: HostModule = require('./createHost.ts');

const host = createHost([require('../plugins/ping.ts'), require('../plugins/report.ts'), require('../plugins/stats.ts'), require('../plugins/logger.ts')]);
const { createLogger }: import('../services/logger.ts').Api = require('../services/logger.ts');

const log = createLogger('discord');

function collectCommands() {
	const commands = new Map<string, BotCommand>();
	for (const command of host.commands) commands.set(command.data.name, command);

	const foldersPath = path.join(__dirname, '..', 'commands');
	for (const folder of fs.readdirSync(foldersPath)) {
		const commandsPath = path.join(foldersPath, folder);
		const commandFiles = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.ts'));
		for (const file of commandFiles) {
			const filePath = path.join(commandsPath, file);
			const command = require(filePath);
			if ('data' in command && 'execute' in command) {
				if (!commands.has(command.data.name)) commands.set(command.data.name, command);
			}
			else {
				log.warn(
					`The command at ${filePath} is missing a required "data" or "execute" property.`,
				);
			}
		}
	}
	return { commands: [...commands.values()].filter((command) => command.enabled?.() !== false), host };
}

const api = { collectCommands, host };
module.exports = api;
export type Api = typeof api;
