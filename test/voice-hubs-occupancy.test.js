const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Collection, Events, VoiceChannel, VoiceState } = require('discord.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-hubs-restart-'));
process.env.DATA_DIR = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, 'voice-hubs.json');
const settle = () => new Promise((resolve) => setImmediate(resolve));

function makeGuild(t, id, ...roomIds) {
	const guild = {
		id,
		available: true,
		channels: { cache: new Collection() },
		voiceStates: { cache: new Collection() },
		members: { cache: new Collection() },
	};
	for (const roomId of roomIds) {
		const room = Object.assign(Object.create(VoiceChannel.prototype), {
			id: roomId,
			name: roomId,
			guild,
			delete: t.mock.fn(async () => undefined),
		});
		guild.channels.cache.set(roomId, room);
	}
	return guild;
}

function setState(guild, id, channelId) {
	const state = Object.assign(Object.create(VoiceState.prototype), { guild, id, channelId });
	guild.voiceStates.cache.set(id, state);
	return state;
}

function restart(t, ...guilds) {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const client = new EventEmitter();
	client.guilds = { cache: new Collection(guilds.map((guild) => [guild.id, guild])) };
	const rooms = {};
	for (const guild of guilds) {
		for (const id of guild.channels.cache.keys()) rooms[id] = guild.id;
	}
	fs.writeFileSync(file, JSON.stringify({ rooms }));
	delete require.cache[require.resolve('../services/voiceHubs.ts')];
	require('../services/voiceHubs.ts').setupVoiceHubs(client);
	client.emit(Events.ClientReady);
	return client;
}

test('restart scans each available guild once and matches discord.js member visibility', async (t) => {
	const guild = makeGuild(t, 'g', 'human', 'bot', 'uncached', 'empty');
	const small = makeGuild(t, 'small', 'alone');
	const offline = makeGuild(t, 'offline', 'unavailable');
	offline.available = false;
	for (const id of ['user1', 'user2', 'disconnected', 'elsewhere']) {
		guild.members.cache.set(id, { id, user: { bot: id === 'user2' } });
	}
	setState(guild, 'user1', 'human');
	setState(guild, 'user2', 'bot');
	setState(guild, 'disconnected', null);
	setState(guild, 'elsewhere', 'other');
	setState(guild, 'missing', 'uncached');
	const scans = [guild, small, offline].map((g) => t.mock.method(g.voiceStates.cache, 'values'));
	const counts = () => scans.map((scan) => scan.mock.callCount());
	restart(t, guild, small, offline);
	assert.deepEqual(counts(), [1, 1, 0]);
	t.mock.timers.tick(10000);
	await settle();
	// Only empty rooms should have scheduled a live recheck.
	assert.deepEqual(counts(), [3, 2, 0]);
	assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).rooms, {
		human: 'g',
		bot: 'g',
		unavailable: 'offline',
	});
});

test('disconnect starts a fresh countdown and reconnect cancels it', async (t) => {
	const guild = makeGuild(t, 'g', 'room');
	const room = guild.channels.cache.get('room');
	guild.members.cache.set('user', { id: 'user' });
	let state = setState(guild, 'user', 'room');
	const client = restart(t, guild);
	function move(channelId) {
		const old = state;
		state = setState(guild, 'user', channelId);
		client.emit(Events.VoiceStateUpdate, old, state);
	}
	move(null);
	t.mock.timers.tick(9000);
	move('room');
	const scans = t.mock.method(guild.voiceStates.cache, 'values');
	t.mock.timers.tick(2000);
	assert.equal(scans.mock.callCount(), 0);
	assert.equal(room.delete.mock.callCount(), 0);
	move(null);
	t.mock.timers.tick(10000);
	await settle();
	assert.equal(room.delete.mock.callCount(), 1);
});

test('a late member cache fill protects both initial deletion and retry without events', async (t) => {
	const guild = makeGuild(t, 'g', 'late', 'retry');
	const late = guild.channels.cache.get('late');
	const retry = guild.channels.cache.get('retry');
	setState(guild, 'first', 'late');
	setState(guild, 'second', 'retry');
	retry.delete.mock.mockImplementationOnce(() => Promise.reject(new Error('offline')));
	restart(t, guild);
	guild.members.cache.set('first', { id: 'first' });
	t.mock.timers.tick(10000);
	await settle();
	assert.equal(late.delete.mock.callCount(), 0);
	assert.equal(retry.delete.mock.callCount(), 1);
	guild.members.cache.set('second', { id: 'second' });
	const scans = t.mock.method(guild.voiceStates.cache, 'values');
	t.mock.timers.tick(60000);
	await settle();
	assert.equal(scans.mock.callCount(), 1);
	assert.equal(retry.delete.mock.callCount(), 1);
});
