import type { Json, Log } from '../services/types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const { Routes }: typeof import('discord.js') = require('discord.js');

const { DATA_DIR }: import('../services/env.ts').Api = require('../services/env.ts');

const STATE_FILE = path.join(DATA_DIR, 'registered-commands.json');

interface Target {
	rest: Pick<import('discord.js').REST, 'put'>;
	clientId: string;
	// Without one, the commands meant for a single server are left out.
	guildId?: string;
	commands: BotCommand[];
	log?: Log;
}

// Commands marked `global: true` (user-installable ones like /x) are registered globally;
// everything else (e.g. /portfolio) stays in GUILD_ID only so other servers never see it.
function splitCommands(commands: BotCommand[]) {
	const bodies = (global: boolean) => commands.filter((command) => (command.global === true) === global).map((command) => command.data.toJSON());
	return { guild: bodies(false), global: bodies(true) };
}

// The put method fully replaces each scope with the current set.
async function registerCommands({ rest, clientId, guildId, commands, log = console }: Target) {
	const bodies = splitCommands(commands);
	const names = (data: Json) => `${data.length}: ${data.map((command: Json) => command.name).join(', ')}`;
	if (guildId) log.log(`Registered guild commands, ${names(await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: bodies.guild }))}`);
	log.log(`Registered global commands, ${names(await rest.put(Routes.applicationCommands(clientId), { body: bodies.global }))}`);
}

// At startup: registers the commands when their definitions changed since this bot last did, so a deploy
// can't leave Discord showing the old ones. Never throws: the bot works with the old definitions too.
async function syncCommands({ stateFile = STATE_FILE, ...target }: Target & { stateFile?: string }) {
	const { clientId, guildId, commands, log = console } = target;
	const hash = crypto.createHash('sha256').update(JSON.stringify([clientId, guildId, splitCommands(commands)])).digest('hex');
	try {
		if (JSON.parse(fs.readFileSync(stateFile, 'utf8')).hash === hash) return false;
	}
	catch {
		// Never registered from here, or the file is unreadable: register again.
	}
	try {
		await registerCommands(target);
		fs.mkdirSync(path.dirname(stateFile), { recursive: true });
		fs.writeFileSync(stateFile, JSON.stringify({ hash }));
		return true;
	}
	catch (error) {
		log.warn('Could not register the slash commands (retried at the next start):', error.message);
		return false;
	}
}

const api = { splitCommands, registerCommands, syncCommands };
module.exports = api;
export type Api = typeof api;
