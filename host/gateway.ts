const fs: typeof import('node:fs') = require('node:fs');
const os: typeof import('node:os') = require('node:os');
const path: typeof import('node:path') = require('node:path');
const { Events, Status }: typeof import('discord.js') = require('discord.js');
const { createLogger }: import('../services/logger.ts').Api = require('../services/logger.ts');

// The compose files' healthcheck looks at this file's age: it is touched while the bot is connected.
const READY_FILE = path.join(os.tmpdir(), 'finalbot-ready');
const CHECK_INTERVAL_MS = 30 * 1000;
// discord.js reconnects by itself. A bot offline for this long is stuck, so the process starts over.
const OFFLINE_LIMIT_MS = 10 * 60 * 1000;

type Client = import('discord.js').Client;

// client.isReady() stays true while a shard reconnects, so the shards are checked too.
function isConnected(client: Client) {
	return client.isReady() && client.ws.shards.every((shard) => shard.status === Status.Ready);
}

// Logs what happens to the connection, keeps READY_FILE fresh, and calls onStuck when the bot stays offline.
// Without an 'error' listener, any client error (a rejected async event handler included) ends the process.
function watchGateway(client: Client, {
	onStuck,
	log = createLogger('discord'),
	readyFile = READY_FILE,
	now = Date.now,
	checkMs = CHECK_INTERVAL_MS,
	offlineLimitMs = OFFLINE_LIMIT_MS,
}: {
	onStuck: () => unknown;
	log?: Pick<Console, 'info' | 'warn' | 'error'>;
	readyFile?: string;
	now?: () => number;
	checkMs?: number;
	offlineLimitMs?: number;
}) {
	client.on(Events.Error, (error) => log.error('Client error:', error));
	client.on(Events.Warn, (message) => log.warn(message));
	client.on(Events.ShardError, (error, shard) => log.warn(`Shard ${shard} connection error:`, error.message));
	client.on(Events.ShardReconnecting, (shard) => log.warn(`Shard ${shard} disconnected, reconnecting.`));
	client.on(Events.ShardResume, (shard, replayed) => log.info(`Shard ${shard} is back (${replayed} events replayed).`));
	client.on(Events.ShardDisconnect, (event, shard) => log.error(`Shard ${shard} closed for good (code ${event.code}): check the token and the intents.`));

	let lastConnectedAt = now();
	let stuck = false;
	// Left over from before a container restart.
	fs.rmSync(readyFile, { force: true });

	function check() {
		if (isConnected(client)) {
			lastConnectedAt = now();
			try {
				fs.writeFileSync(readyFile, '');
			}
			catch (error) {
				log.warn('Could not write the ready file:', error.message);
			}
		}
		else if (!stuck && now() - lastConnectedAt >= offlineLimitMs) {
			stuck = true;
			log.error(`Offline for ${Math.round((now() - lastConnectedAt) / 60000)} minutes; restarting.`);
			onStuck();
		}
	}

	client.once(Events.ClientReady, check);
	const timer = setInterval(check, checkMs);
	return { check, stop: () => clearInterval(timer) };
}

const api = { watchGateway, isConnected, READY_FILE };
module.exports = api;
export type Api = typeof api;
