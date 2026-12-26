const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCache } = require('../services/web/cache.ts');
const { createDirectory } = require('../services/web/directory.ts');

test('the 1001st key evicts only the first insertion, even after a hit', async () => {
	const cache = createCache(60_000);
	let loads = 0;
	const read = (i) => cache(String(i), async () => ++loads);
	for (let i = 0; i < 1000; i++) assert.equal(await read(i), i + 1);
	assert.equal(await read(0), 1);
	assert.equal(await read(1000), 1001);
	for (let i = 1; i <= 1000; i++) assert.equal(await read(i), i + 1);
	assert.equal(await read(0), 1002);
});

test('hits keep the original TTL and a refresh at capacity becomes the newest entry', async (t) => {
	let now = 0;
	t.mock.method(Date, 'now', () => now);
	const cache = createCache(100);
	let loads = 0;
	const read = (i) => cache(String(i), async () => ++loads);
	assert.equal(await read(0), 1);
	now = 99;
	for (let i = 1; i < 1000; i++) await read(i);
	assert.equal(await read(0), 1);
	now = 100;
	assert.equal(await read(0), 1001);
	for (let i = 1; i < 1000; i++) assert.equal(await read(i), i + 1);
	assert.equal(await read(1000), 1002);
	assert.equal(await read(0), 1001);
	assert.equal(await read(1), 1003);
});

test('concurrent callers share a pending request and can retry after rejection', async () => {
	const cache = createCache(60_000);
	const pending = Promise.withResolvers();
	const first = cache('a', () => pending.promise);
	assert.equal(cache('a', assert.fail), first);
	pending.reject(new Error('unavailable'));
	await assert.rejects(first, /unavailable/);
	assert.equal(await cache('a', async () => 'retry'), 'retry');
});

test('a late rejection cannot remove a newer request for the same key', async (t) => {
	let now = 0;
	t.mock.method(Date, 'now', () => now);
	const cache = createCache(100);
	const pending = Promise.withResolvers();
	const first = cache('a', () => pending.promise);
	now = 100;
	const next = cache('a', async () => 'new');
	pending.reject(new Error('late'));
	await assert.rejects(first, /late/);
	assert.equal(cache('a', assert.fail), next);
});

test('directory membership is isolated by both viewer and guild', async () => {
	const directory = createDirectory({
		get: async (route) => {
			const [, , id, , user] = route.split('/');
			if (!user) return { id, roles: [{ id: 'admin', permissions: '8' }] };
			return { roles: id === '1' && user === '2' ? ['admin'] : [] };
		},
	});
	assert.equal((await directory.access('1', '2')).seesAll, true);
	assert.equal(await directory.access('1', '3'), null);
	assert.equal(await directory.access('4', '2'), null);
});
