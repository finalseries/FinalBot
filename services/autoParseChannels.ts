const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');

const { DATA_DIR }: import('./env.ts').Api = require('./env.ts');
const { createLogger }: import('./logger.ts').Api = require('./logger.ts');

// Who subscribed a channel, and when.
interface Subscription {
	guildId: string;
	by: string;
	at: string;
}

type ChannelStore = ReturnType<typeof createChannelStore>;

function createChannelStore({
	dir = DATA_DIR,
	fsImpl = fs,
	log = createLogger('media'),
	now = Date.now,
	maxPerGuild = 50,
}: {
	dir?: string;
	fsImpl?: typeof fs;
	log?: Pick<Console, 'warn'>;
	now?: () => number;
	maxPerGuild?: number;
} = {}) {
	const file = path.join(dir, 'auto-parse-channels.json');
	const channels = new Map<string, Subscription>();
	let loadFailed = false;
	try {
		const data = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
		if (
			data?.version !== 1 ||
			!data.channels ||
			typeof data.channels !== 'object' ||
			Array.isArray(data.channels)
		) {
			throw new TypeError('Invalid subscription file');
		}
		const entries = Object.entries<Subscription>(data.channels);
		for (const [id, entry] of entries) {
			if (
				!id ||
				typeof entry?.guildId !== 'string' ||
				!entry.guildId ||
				typeof entry.by !== 'string' ||
				!entry.by ||
				typeof entry.at !== 'string' ||
				!Number.isFinite(Date.parse(entry.at))
			) {
				throw new TypeError('Invalid subscription');
			}
		}
		for (const [id, entry] of entries) channels.set(id, entry);
	}
	catch (error) {
		if (error.code !== 'ENOENT') {
			log.warn('Cannot load auto-parse subscriptions:', error.message);
			if (error instanceof SyntaxError || error instanceof TypeError) {
				try {
					fsImpl.renameSync(file, file + '.corrupt-' + now());
				}
				catch (renameError) {
					log.warn('Cannot archive corrupt subscriptions:', renameError.message);
				}
			}
			else {
				loadFailed = true;
			}
		}
	}

	function save() {
		try {
			fsImpl.mkdirSync(dir, { recursive: true });
			fsImpl.writeFileSync(
				file + '.tmp',
				JSON.stringify({ version: 1, channels: Object.fromEntries(channels) }),
			);
			fsImpl.renameSync(file + '.tmp', file);
		}
		catch (error) {
			log.warn('Cannot save auto-parse subscriptions:', error.message);
		}
	}

	function list(guildId: string) {
		return Array.from(channels)
			.filter(([, entry]) => entry.guildId === guildId)
			.map(([channelId, { by, at }]) => ({ channelId, by, at }))
			.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
	}

	function unsubscribe(id: string) {
		if (loadFailed) return null;
		if (!channels.delete(id)) return false;
		save();
		return true;
	}

	return {
		get size() {
			return channels.size;
		},
		maxPerGuild,
		list,
		isSubscribed: (id: string) => channels.has(id),
		subscribe(guildId: string, channelId: string, by: string) {
			if (loadFailed) return null;
			if (channels.has(channelId)) return 'exists';
			if (list(guildId).length >= maxPerGuild) return 'limit';
			channels.set(channelId, { guildId, by, at: new Date(now()).toISOString() });
			save();
			return 'added';
		},
		unsubscribe,
		forgetChannel: unsubscribe,
		forgetGuild(guildId: string) {
			const entries = list(guildId);
			for (const { channelId } of entries) channels.delete(channelId);
			if (entries.length) save();
		},
	};
}

function autoParseTarget(message: import('discord.js').Message) {
	if (!message.guildId) return null;
	return message.channel?.isThread() ? message.channel.parentId : message.channelId;
}

function shouldAutoParse(message: import('discord.js').Message, store: Pick<ChannelStore, 'isSubscribed'>, { dmEnabled = false } = {}) {
	return message.guildId ? store.isSubscribed(autoParseTarget(message) as string) : dmEnabled;
}

const api = { createChannelStore, autoParseTarget, shouldAutoParse };
module.exports = api;
export type Api = typeof api;
