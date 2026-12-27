const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Collection, Events } = require('discord.js');

function setup(t, data) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-hubs-'));
	const file = path.join(dir, 'voice-hubs.json');
	fs.writeFileSync(file, JSON.stringify(data));
	const env = require.resolve('../services/env.ts');
	const modulePath = require.resolve('../services/voiceHubs.ts');
	require.cache[env] = { loaded: true, exports: { DATA_DIR: dir } };
	t.after(() => {
		delete require.cache[modulePath];
		delete require.cache[env];
		fs.rmSync(dir, { recursive: true, force: true });
	});
	const api = require(modulePath);
	const client = new EventEmitter();
	const guild = { id: 'active', available: true, channels: { cache: new Collection() } };
	client.guilds = {
		cache: new Collection([
			['active', guild],
			['down', { available: false }],
		]),
	};
	api.setupVoiceHubs(client);
	const writes = t.mock.method(fs, 'writeFileSync');
	return { client, guild, api, writes, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('startup saves missing channels and guilds together, keeping unavailable guilds', (t) => {
	const { client, guild, api, writes, read } = setup(t, {
		hubs: { hub: 'active', gone: 'missing', offline: 'down' },
		rooms: { busy: 'active', deleted: 'active', lost: 'missing', pending: 'down' },
		roomHubs: { busy: 'hub', deleted: 'hub', lost: 'gone', pending: 'offline' },
	});
	guild.channels.cache.set('hub', { members: new Collection() });
	guild.channels.cache.set('busy', { members: new Collection([['user', {}]]) });
	client.emit(Events.ClientReady);
	assert.equal(writes.mock.callCount(), 1);
	assert.deepEqual(read(), {
		hubs: { hub: 'active', offline: 'down' },
		rooms: { busy: 'active', pending: 'down' },
		roomHubs: { busy: 'hub', pending: 'offline' },
	});
	assert.equal(api.isHub('gone'), false);
	assert.equal(api.hubOfRoom('deleted'), undefined);
	assert.equal(api.hubOfRoom('pending'), 'offline');
});

test('unchanged startup and reconnect do not write, ordinary deletes save immediately', (t) => {
	const { client, guild, writes, read } = setup(t, { hubs: { hub: 'active' } });
	guild.channels.cache.set('hub', { members: new Collection() });
	client.emit(Events.ClientReady);
	client.emit(Events.ShardDisconnect);
	guild.channels.cache.clear();
	client.emit(Events.ShardResume);
	client.emit(Events.ClientReady);
	assert.equal(writes.mock.callCount(), 0);
	client.emit(Events.ChannelDelete, { id: 'hub' });
	assert.deepEqual(read().hubs, {});
	client.emit(Events.ChannelDelete, { id: 'hub' });
	assert.equal(writes.mock.callCount(), 1);
});

test('startup keeps empty room timers and a join cancels deletion', (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const { client, guild, writes, read } = setup(t, {
		rooms: { empty: 'active', joined: 'active' },
		roomHubs: { empty: 'hub', joined: 'hub' },
	});
	for (const id of ['empty', 'joined']) {
		guild.channels.cache.set(id, { id, guild, members: new Collection() });
	}
	client.emit(Events.ClientReady);
	client.emit(Events.VoiceStateUpdate, { channelId: null }, { channelId: 'joined' });
	guild.channels.cache.clear();
	t.mock.timers.tick(9999);
	assert.equal(writes.mock.callCount(), 0);
	t.mock.timers.tick(1);
	assert.equal(writes.mock.callCount(), 1);
	assert.deepEqual(read(), {
		hubs: {},
		rooms: { joined: 'active' },
		roomHubs: { joined: 'hub' },
	});
});

test('a later cache error still persists completed cleanup and propagates', (t) => {
	const { client, guild, writes, read } = setup(t, {
		hubs: { gone: 'missing', broken: 'active', later: 'missing' },
	});
	t.mock.method(guild.channels.cache, 'get', () => {
		throw new Error('cache error');
	});
	assert.throws(() => client.emit(Events.ClientReady), /cache error/);
	assert.equal(writes.mock.callCount(), 1);
	assert.deepEqual(read().hubs, { broken: 'active', later: 'missing' });
});

test('failed replacement leaves the old store intact until the next normal save', (t) => {
	const data = {
		hubs: { gone: 'missing', offline: 'down' },
		rooms: { lost: 'active' },
		roomHubs: { lost: 'gone' },
	};
	const { client, api, writes, read } = setup(t, data);
	const warn = t.mock.method(console, 'warn', () => undefined);
	const rename = t.mock.method(fs, 'renameSync', () => {
		throw new Error('rename failed');
	});
	client.emit(Events.ClientReady);
	assert.equal(writes.mock.callCount(), 1);
	assert.equal(warn.mock.callCount(), 1);
	assert.deepEqual(read(), data);
	assert.equal(api.isHub('gone'), false);
	assert.equal(api.hubOfRoom('lost'), undefined);
	rename.mock.restore();
	client.emit(Events.ChannelDelete, { id: 'offline' });
	assert.deepEqual(read(), { hubs: {}, rooms: {}, roomHubs: {} });
});
