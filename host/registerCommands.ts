import type { Json, Log } from '../services/types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const { Routes }: typeof import('discord.js') = require('discord.js');

const { DATA_DIR }: import('../services/env.ts').Api = require('../services/env.ts');
const { createLogger }: import('../services/logger.ts').Api = require('../services/logger.ts');

const STATE_FILE = path.join(DATA_DIR, 'registered-commands.json');

interface Target {
	rest: Pick<import('discord.js').REST, 'get' | 'put'>;
	clientId: string;
	// Without one, the commands meant for a single server are left out.
	guildId?: string;
	commands: BotCommand[];
	log?: Log;
	stateFile?: string;
}

// Commands marked `global: true` (user-installable ones like /x) are registered globally;
// everything else (e.g. /portfolio) stays in GUILD_ID only so other servers never see it.
function splitCommands(commands: BotCommand[]) {
	const bodies = (global: boolean) => commands.filter((command) => (command.global === true) === global).map((command) => command.data.toJSON());
	return { guild: bodies(false), global: bodies(true) };
}

// Version ids let a startup detect a manual deployment from another machine.
function versions(commands: Json) {
	return commands.map((command: Json) => `${command.id}:${command.version}`).sort().join(',');
}

async function registerCommands({ rest, clientId, guildId, commands, log = createLogger('discord'), stateFile = STATE_FILE }: Target, force = true) {
	const bodies = splitCommands(commands);
	const scopes = [];
	if (guildId) scopes.push({ name: 'guild', route: Routes.applicationGuildCommands(clientId, guildId), body: bodies.guild });
	scopes.push({ name: 'global', route: Routes.applicationCommands(clientId), body: bodies.global });
	const hash = crypto.createHash('sha256').update(JSON.stringify([clientId, guildId, bodies])).digest('hex');
	if (!force && fs.existsSync(stateFile)) {
		let previous;
		try {
			previous = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
		}
		catch {
			// No usable record yet.
		}
		if (previous?.hash === hash && Array.isArray(previous.versions)) {
			const current = await Promise.all(scopes.map(async ({ route }) => versions(await rest.get(route))));
			if (current.every((value, i) => value === previous.versions[i])) return false;
		}
	}

	const registered = [];
	for (const { name, route, body } of scopes) {
		const data: Json = await rest.put(route, { body });
		registered.push(versions(data));
		log.info(`Registered ${name} commands, ${data.length}: ${data.map((command: Json) => command.name).join(', ')}`);
	}
	try {
		fs.mkdirSync(path.dirname(stateFile), { recursive: true });
		fs.writeFileSync(stateFile, JSON.stringify({ hash, versions: registered }));
	}
	catch (error) {
		log.warn('Could not save the registration record:', error.message);
	}
	return true;
}

async function syncCommands(target: Target) {
	try {
		return await registerCommands(target, false);
	}
	catch (error) {
		(target.log ?? createLogger('discord')).warn('Could not register the slash commands (retried at the next start):', error.message);
		return false;
	}
}

const api = { splitCommands, registerCommands, syncCommands };
module.exports = api;
export type Api = typeof api;
