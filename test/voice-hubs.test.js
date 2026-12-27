const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Events } = require('discord.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-hubs-'));
process.env.DATA_DIR = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { createHub, setupVoiceHubs, hubOfRoom } = require('../services/voiceHubs.ts');
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a late room cannot pull someone out of another channel and a failed deletion retries', async (t) => {
	const client = new EventEmitter();
	setupVoiceHubs(client);
	const guild = { id: 'g', name: 'guild', channels: { cache: new Map(), create: async () => ({ id: 'hub', name: 'hub', guild }) } };
	const hub = await createHub(guild, { name: 'hub' });
	const pending = Promise.withResolvers();
	guild.channels.create = () => pending.promise;
	const member = { displayName: 'A', voice: { channelId: hub.id, setChannel: t.mock.fn() } };
	const room = { guild, id: 'room', name: 'A', members: new Map(), delete: t.mock.fn(async () => undefined) };
	room.delete.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
	guild.channels.cache.set(room.id, room);
	t.mock.timers.enable({ apis: ['setTimeout'] });
	client.emit(Events.VoiceStateUpdate, { channelId: null }, { channelId: hub.id, channel: hub, member });
	member.voice.channelId = 'other';
	pending.resolve(room);
	await settle();
	assert.equal(member.voice.setChannel.mock.callCount(), 0);
	assert.equal(hubOfRoom(room.id), hub.id);
	t.mock.timers.tick(10000);
	await settle();
	assert.equal(room.delete.mock.callCount(), 1);
	assert.equal(hubOfRoom(room.id), hub.id);
	t.mock.timers.tick(60000);
	await settle();
	assert.equal(room.delete.mock.callCount(), 2);
	assert.equal(hubOfRoom(room.id), undefined);
});

test('unknown rooms are forgotten and persistent deletion failures have a retry limit', async (t) => {
	const client = new EventEmitter();
	const guild = { id: 'g', available: true, channels: { cache: new Map() } };
	client.guilds = { cache: new Map([[guild.id, guild]]) };
	const file = path.join(dir, 'voice-hubs.json');
	fs.writeFileSync(file, JSON.stringify({ rooms: { gone: 'g', denied: 'g' }, roomHubs: { gone: 'hub', denied: 'hub' } }));
	setupVoiceHubs(client);
	const fail = (code) => t.mock.fn(async () => { throw Object.assign(new Error('delete failed'), { code }); });
	const gone = fail(10003);
	const denied = fail(50013);
	guild.channels.cache.set('gone', { id: 'gone', name: 'gone', guild, members: new Map(), delete: gone });
	guild.channels.cache.set('denied', { id: 'denied', name: 'denied', guild, members: new Map(), delete: denied });
	t.mock.timers.enable({ apis: ['setTimeout'] });
	client.emit(Events.ClientReady);
	for (const delay of [10000, 60000, 60000, 60000, 60000]) {
		t.mock.timers.tick(delay);
		await settle();
	}
	assert.equal(gone.mock.callCount(), 1);
	assert.equal(hubOfRoom('gone'), undefined);
	assert.equal(denied.mock.callCount(), 3);
	assert.equal(hubOfRoom('denied'), 'hub');
	assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).rooms, { denied: 'g' });
});
