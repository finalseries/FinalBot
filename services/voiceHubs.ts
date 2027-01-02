const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const { ChannelType, Events, RESTJSONErrorCodes }: typeof import('discord.js') = require('discord.js');

// "Join to create" voice channels. A hub is a voice channel limited to one person: whoever joins
// it gets a new voice channel of their own (no user limit) and is moved there. Those rooms are
// deleted after staying empty for EMPTY_DELETE_MS.
// Hub and room ids (with their guild ids) are kept in a JSON file so both survive restarts.
const { DATA_DIR }: import('./env.ts').Api = require('./env.ts');
const STORE_PATH = path.join(DATA_DIR, 'voice-hubs.json');
const EMPTY_DELETE_MS = 10 * 1000;
const DELETE_RETRY_MS = 60 * 1000;
const DELETE_ATTEMPTS = 3;

type VoiceBasedChannel = import('discord.js').VoiceBasedChannel;

// channel id -> guild id
const hubs = new Map<string, string>();
const rooms = new Map<string, string>();
// room id -> the hub it was opened from
const roomHubs = new Map<string, string>();
const deleteTimers = new Map<string, NodeJS.Timeout>();

function loadStore() {
	try {
		const data = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
		for (const [id, guildId] of Object.entries<string>(data.hubs ?? {})) hubs.set(id, guildId);
		for (const [id, guildId] of Object.entries<string>(data.rooms ?? {})) rooms.set(id, guildId);
		for (const [id, hubId] of Object.entries<string>(data.roomHubs ?? {})) roomHubs.set(id, hubId);
	}
	catch (error) {
		if (error.code !== 'ENOENT') console.warn('[voice] Could not read the voice hub store:', error.message);
	}
}

function saveStore() {
	try {
		fs.mkdirSync(DATA_DIR, { recursive: true });
		const data = { hubs: Object.fromEntries(hubs), rooms: Object.fromEntries(rooms), roomHubs: Object.fromEntries(roomHubs) };
		// Write then rename, so a crash mid-write never leaves a half-written file.
		const tempPath = `${STORE_PATH}.tmp`;
		fs.writeFileSync(tempPath, JSON.stringify(data, null, '\t'));
		fs.renameSync(tempPath, STORE_PATH);
	}
	catch (error) {
		console.warn('[voice] Could not save the voice hub store:', error.message);
	}
}

function cancelDelete(channelId: string) {
	clearTimeout(deleteTimers.get(channelId));
	deleteTimers.delete(channelId);
}

function forget(channelId: string) {
	cancelDelete(channelId);
	const wasHub = hubs.delete(channelId);
	const wasRoom = rooms.delete(channelId);
	roomHubs.delete(channelId);
	if (wasHub || wasRoom) saveStore();
}

async function createHub(guild: import('discord.js').Guild, { name, parent }: { name: string; parent?: import('discord.js').CategoryChannelResolvable | null }) {
	const hub = await guild.channels.create({
		name,
		type: ChannelType.GuildVoice,
		parent: parent ?? null,
		userLimit: 1,
	});
	hubs.set(hub.id, guild.id);
	saveStore();
	console.log(`[voice] Created hub "${hub.name}" in ${guild.name}`);
	return hub;
}

// Deletes a room once it has stayed empty for EMPTY_DELETE_MS; anyone joining meanwhile cancels it.
function scheduleDelete(room: VoiceBasedChannel, attempt = 1) {
	if (!rooms.has(room.id) || deleteTimers.has(room.id)) return;
	deleteTimers.set(
		room.id,
		setTimeout(async () => {
			deleteTimers.delete(room.id);
			const current = room.guild.channels.cache.get(room.id) as VoiceBasedChannel | undefined;
			if (!current) {
				forget(room.id);
				return;
			}
			if (current.members.size > 0) return;
			try {
				await current.delete('Dynamic voice channel stayed empty');
				forget(room.id);
				console.log(`[voice] Deleted empty room "${current.name}"`);
			}
			catch (error) {
				if (error.code === RESTJSONErrorCodes.UnknownChannel) {
					forget(room.id);
					return;
				}
				console.warn(`[voice] Could not delete room "${current.name}":`, error.message);
				if (attempt < DELETE_ATTEMPTS && !current.members.size) scheduleDelete(current, attempt + 1);
			}
		}, attempt === 1 ? EMPTY_DELETE_MS : DELETE_RETRY_MS),
	);
}

// Opens a room next to the hub (same category, so it inherits its permissions) and moves the member in.
async function openRoomFor(member: import('discord.js').GuildMember, hub: VoiceBasedChannel) {
	const room = await hub.guild.channels.create({
		name: `${member.displayName} 的频道`,
		type: ChannelType.GuildVoice,
		parent: hub.parentId,
	});
	rooms.set(room.id, hub.guild.id);
	roomHubs.set(room.id, hub.id);
	saveStore();
	console.log(`[voice] Opened room "${room.name}" from hub "${hub.name}"`);

	// Channel creation can finish after the member has moved elsewhere.
	if (member.voice.channelId !== hub.id) {
		scheduleDelete(room);
		return;
	}
	try {
		await member.voice.setChannel(room);
	}
	catch (error) {
		// They left the hub before the move: the room is empty, so let it expire.
		console.warn(`[voice] Could not move ${member.displayName} into "${room.name}":`, error.message);
		scheduleDelete(room);
	}
}

function handleVoiceStateUpdate(oldState: import('discord.js').VoiceState, newState: import('discord.js').VoiceState) {
	// Mute, deafen, streaming etc. also fire this event without changing channels.
	if (oldState.channelId === newState.channelId) return;

	if (newState.channelId && rooms.has(newState.channelId)) {
		cancelDelete(newState.channelId);
	}
	if (oldState.channel && rooms.has(oldState.channelId as string) && oldState.channel.members.size === 0) {
		scheduleDelete(oldState.channel);
	}
	if (newState.channel && hubs.has(newState.channelId as string) && newState.member) {
		openRoomFor(newState.member, newState.channel).catch((error) =>
			console.warn(`[voice] Could not open a room from hub "${newState.channel!.name}":`, error.message),
		);
	}
}

// Catches up on what happened while the bot was offline: rooms left empty get deleted, people
// waiting in a hub get their room, and channels deleted meanwhile are forgotten.
function resumeAfterRestart(client: import('discord.js').Client) {
	// channel.members scans the whole guild. Share one snapshot only for this synchronous
	// recovery pass. The deletion timer still checks live membership before deleting.
	const occupiedByGuild = new Map<string, Set<string>>();
	function hasMembers(room: VoiceBasedChannel) {
		const { guild } = room;
		const states = guild?.voiceStates?.cache;
		if (!states) return room.members.size > 0;
		let occupied = occupiedByGuild.get(guild.id);
		if (!occupied) {
			occupied = new Set<string>();
			for (const state of states.values()) {
				if (state.channelId && state.member) occupied.add(state.channelId);
			}
			occupiedByGuild.set(guild.id, occupied);
		}
		return occupied.has(room.id);
	}

	for (const [channelId, guildId] of [...hubs, ...rooms]) {
		const guild = client.guilds.cache.get(guildId);
		// An unavailable guild (Discord outage) still has its channels; check again next restart.
		if (guild && !guild.available) continue;
		const channel = guild?.channels.cache.get(channelId) as VoiceBasedChannel | undefined;
		if (!channel) {
			forget(channelId);
			continue;
		}
		if (rooms.has(channelId) && !hasMembers(channel)) {
			scheduleDelete(channel);
		}
		if (hubs.has(channelId)) {
			for (const member of channel.members.values()) {
				openRoomFor(member, channel).catch((error) =>
					console.warn(`[voice] Could not open a room from hub "${channel.name}":`, error.message),
				);
			}
		}
	}
}

// Needs the GuildVoiceStates intent.
function setupVoiceHubs(client: import('discord.js').Client) {
	loadStore();
	client.once(Events.ClientReady, () => resumeAfterRestart(client));
	client.on(Events.VoiceStateUpdate, handleVoiceStateUpdate);
	client.on(Events.ChannelDelete, (channel) => forget(channel.id));
}

function isHub(channelId: string) {
	return hubs.has(channelId);
}

// Statistics count every room as its hub: the rooms themselves only live for a while.
function hubOfRoom(channelId: string) {
	return roomHubs.get(channelId);
}

const api = {
	setupVoiceHubs,
	createHub,
	isHub,
	hubOfRoom,
};
module.exports = api;
export type Api = typeof api;
