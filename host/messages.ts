import type { Client, Message, TextBasedChannel } from 'discord.js';
const { Events, Options }: typeof import('discord.js') = require('discord.js');

// Leave DM cards and all other managers at discord.js defaults.
const makeCache = Options.cacheWithLimits({
	...Options.DefaultMakeCacheSettings,
	GuildMessageManager: 8,
});

declare module 'discord.js' {
	interface ClientEvents {
		botMessageCreate: ClientEvents['messageCreate'];
	}
}

// A resumed shard can replay creates after discord.js has evicted the Message.
// Remember only IDs, in insertion order, for the lifetime of the channel.
const recent = new WeakMap<TextBasedChannel, Set<string>>();
function isReplay(message: Message) {
	const channel = message.guildId && message.channel;
	if (!channel) return false;
	let ids = recent.get(channel);
	if (!ids) {
		ids = new Set();
		recent.set(channel, ids);
	}
	if (ids.has(message.id)) return true;
	if (ids.size === 200) ids.delete(ids.values().next().value!);
	ids.add(message.id);
	return false;
}

// Decide once before fan-out. Keep the client's normal async error handling.
const connected = new WeakSet<Client>();
function onMessageCreate(client: Client, listener: (message: Message) => unknown) {
	if (!connected.has(client)) {
		connected.add(client);
		client.on(Events.MessageCreate, (message) => {
			if (!isReplay(message)) client.emit('botMessageCreate', message);
		});
	}
	client.on('botMessageCreate', listener);
}

const api = { makeCache, onMessageCreate };
module.exports = api;
export type Api = typeof api;
