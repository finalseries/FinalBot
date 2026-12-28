const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setImmediate } = require('node:timers/promises');
const { ActivityType, Collection, Events } = require('discord.js');
const lifecycle = require('../services/lifecycle.ts');
const stores = require('../services/stats/store.ts');

process.env.STATS_PRESENCE_INTENT = 'true';
process.env.STATS_MEMBERS_INTENT = 'true';

async function setup(t) {
	let now = Date.UTC(2026, 0, 1);
	t.mock.method(Date, 'now', () => now);
	t.mock.method(global, 'setInterval', () => ({ unref: () => undefined }));
	const store = stores.createStore(':memory:', { timeZone: 'UTC' });
	t.after(() => store.close());
	t.mock.method(stores, 'getStore', () => store);
	const life = lifecycle.createLifecycle({ exit: () => undefined });
	t.mock.method(lifecycle, 'onShutdown', life.onShutdown);
	t.mock.method(lifecycle, 'isShuttingDown', life.isShuttingDown);
	// Each tracker owns its collector and captures the store and clock on load.
	const tracker = require('../services/stats/tracker.ts');
	t.after(() => delete require.cache[require.resolve('../services/stats/tracker.ts')]);
	const client = new EventEmitter();
	const cache = new Collection();
	client.guilds = { cache };
	const { tick } = tracker.startTracking(client);
	// Finish the startup tick and counters before adding any guilds.
	await setImmediate();
	const advance = (seconds) => {
		now += seconds * 1000;
	};
	return { store, tracker, life, client, cache, tick, advance };
}

function guild(id, users = 1) {
	const voiceStates = { cache: new Collection() };
	const presences = { cache: new Collection() };
	for (let i = 1; i <= users; i++) {
		voiceStates.cache.set(String(i), { id: String(i), channelId: 'room' });
		const game = { name: 'Game', type: ActivityType.Playing };
		presences.cache.set(String(i), { activities: [game, game] });
	}
	return { id, available: true, voiceStates, presences };
}

test('only watched, available guilds are checked, including after reconnect', async (t) => {
	const { store, cache, tick } = await setup(t);
	for (let i = 0; i < 10000; i++) cache.set(String(i), { id: String(i), available: true });
	store.turnOn('missing');
	store.turnOn('12');
	cache.get('12').available = false;
	store.turnOn('34');
	cache.set('34', guild('34'));
	const checked = t.mock.method(store, 'isEnabled');
	await tick();
	assert.deepEqual(
		checked.mock.calls.map((call) => call.arguments[0]),
		['34'],
	);
	cache.delete('34');
	cache.set('12', guild('12'));
	await tick();
	assert.equal(store.top('12', 'activities', 1, 1)[0].value, 60);
	assert.equal(store.top('34', 'activities', 1, 1)[0].value, 60);
});

test('dense ticks skip the extra query and adapt when most guilds turn off', async (t) => {
	const { store, cache, tick } = await setup(t);
	for (const id of ['a', 'b', 'c']) {
		store.turnOn(id);
		cache.set(id, guild(id));
	}
	const listed = t.mock.method(store, 'enabledGuilds');
	await tick();
	await tick();
	for (const id of cache.keys()) assert.equal(store.top(id, 'activities', 1, 1)[0].value, 120);
	assert.equal(listed.mock.callCount(), 1);
	store.turnOff('a');
	store.turnOff('b');
	await tick();
	const checked = t.mock.method(store, 'isEnabled');
	await tick();
	assert.equal(listed.mock.callCount(), 2);
	assert.equal(checked.mock.callCount(), 1);
	assert.equal(store.top('c', 'activities', 1, 1)[0].value, 240);
});

test('a candidate switched off during sampling is never read', async (t) => {
	const { store, tracker, cache, tick } = await setup(t);
	for (const id of ['a', 'b']) store.turnOn(id);
	t.mock.method(store, 'enabledGuilds', () => ['a', 'b']);
	const first = guild('a');
	t.mock.method(first.voiceStates.cache, 'filter', () => {
		queueMicrotask(() => {
			store.turnOff('b');
			tracker.forget('b');
		});
		return new Collection();
	});
	cache.set('a', first);
	cache.set('b', guild('b'));
	const read = t.mock.method(cache.get('b').voiceStates.cache, 'filter');
	await tick();
	assert.equal(read.mock.callCount(), 0);
	assert.equal(store.top('a', 'activities', 1, 1)[0].value, 60);
});

test('voice privacy changes split time, and shutdown closes voice without another game tick', async (t) => {
	const { store, tracker, cache, tick, advance, life } = await setup(t);
	store.turnOn('a');
	cache.set('a', guild('a', 2000));
	tracker.setPrivate('1', true);
	await tick();
	advance(30);
	tracker.setPrivate('1', false);
	advance(30);
	await tick();
	advance(15);
	await life.shutdown('test');
	await tick();
	assert.equal(store.overview('a', 1).voiceSeconds, 2000 * 75);
	assert.equal(store.overview('a', 1, { userId: '1' }).voiceSeconds, 45);
	assert.equal(store.top('a', 'activities', 1, 1)[0].value, 2000 * 120);
});

test('a failed check or voice read is isolated and a failed listing still flushes', async (t) => {
	const { store, client, cache, tick } = await setup(t);
	const warn = t.mock.method(console, 'warn', () => undefined);
	for (const id of ['d', 'e', 'f']) cache.set(id, guild(id));
	for (const id of ['a', 'b', 'c']) {
		store.turnOn(id);
		cache.set(id, guild(id));
	}
	const enabled = store.isEnabled;
	t.mock.method(store, 'isEnabled', (id) => {
		if (id === 'a') throw new Error('check failed');
		return enabled(id);
	});
	t.mock.method(cache.get('b').voiceStates.cache, 'filter', () => {
		throw new Error('voice failed');
	});
	await tick();
	assert.equal(store.top('c', 'activities', 1, 1)[0].value, 60);
	const save = t.mock.method(store, 'add');
	client.emit(Events.GuildMemberAdd, { guild: cache.get('c') });
	await setImmediate();
	t.mock.method(store, 'enabledGuilds', () => {
		throw new Error('listing failed');
	});
	await tick();
	assert.equal(save.mock.calls[0].arguments[0].members[0].joins, 1);
	assert.deepEqual(warn.mock.calls.map((call) => call.arguments[1]).sort(), [
		'check failed',
		'listing failed',
		'voice failed',
	]);
});
