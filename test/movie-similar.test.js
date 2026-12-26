const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, history, movie, prefix, vector } = require('./helpers/movie-history.js');
const day = 24 * 60 * 60 * 1000;

test('legacy vectors stay usable and a restart continues the bounded check without billing', async () => {
	const f = fixture();
	const items = history(400);
	for (const item of items) f.seed(item, 1, null);
	const first = await f.find(items, [movie(400)]);
	assert.equal(first.get(400).length, 5);
	assert.deepEqual(f.details, ['/movie/1', '/movie/2', '/movie/3', '/movie/4', '/movie/400']);
	assert.equal(f.charges.length, 0);
	assert.equal(f.writes.length, 1);
	assert.equal(Object.keys(f.writes[0]).length, 4);
	const restarted = fixture();
	for (const [key, entry] of f.saved) restarted.saved.set(key, entry);
	assert.deepEqual(await restarted.find(items, [movie(400)]), first);
	assert.deepEqual(restarted.details, [
		'/movie/5',
		'/movie/6',
		'/movie/7',
		'/movie/8',
		'/movie/400',
	]);
	assert.equal(restarted.charges.length, 0);
});

test('only a changed history synopsis is billed when checks become due', async (t) => {
	const f = fixture();
	const items = [movie(1), movie(2, 'tv'), movie(3)];
	const now = Date.now();
	for (const item of items) f.seed(item, 1, now);
	const clock = t.mock.method(Date, 'now', () => now + 90 * day - 1);
	const original = f.mock.details;
	f.mock.details = (id) => (id === 2 ? { ...original(id), overview: 'changed' } : original(id));
	f.mock.embed = () => vector(0);
	await f.find(items, [movie(3)]);
	assert.deepEqual(f.details, ['/movie/3']);
	clock.mock.mockImplementation(() => now + 90 * day);
	const updated = await f.find(items, [movie(3)]);
	assert.ok(updated.get(3)[1].similarity < 0.05);
	assert.deepEqual(await f.find(items, [movie(3)]), updated);
	assert.deepEqual(f.details, ['/movie/3', '/movie/1', '/tv/2', '/movie/3', '/movie/3']);
	assert.equal(f.charges.length, 1);
	assert.equal(f.charges[0].caller.id, 'fixture');
	assert.equal(f.charges[0].body.input.length, 1);
	assert.match(f.charges[0].body.input[0], /changed/);
	assert.equal(f.saved.get(prefix + 'tv:2').checkedAt, now + 90 * day);
	assert.equal(f.saved.get(prefix + 'movie:1').checkedAt, now + 90 * day);
});

test('a rate-limited history check keeps the old vector without waiting or retrying', async (t) => {
	const f = fixture();
	f.seed(movie(1), 1, null);
	f.seed(movie(2), 1);
	const original = f.mock.details;
	f.mock.details = (id) => (id === 1 ? { ...original(id), overview: 'changed' } : original(id));
	f.mock.status = 429;
	const waits = t.mock.method(global, 'setTimeout', (resume) => resume());
	const first = await f.find([movie(1)], [movie(2)]);
	assert.equal(first.get(2)[0].id, 1);
	assert.deepEqual(await f.find([movie(1)], [movie(2)]), first);
	assert.equal(waits.mock.callCount(), 0);
	assert.equal(f.charges.length, 1);
	assert.equal(f.charges[0].timeoutMs, 3000);
	assert.equal(f.writes.length, 0);
});

test('failed history checks keep old evidence and leave room for other titles', async (t) => {
	const f = fixture();
	const now = Date.now();
	const clock = t.mock.method(Date, 'now', () => now);
	const items = history(5);
	for (const item of items) f.seed(item, 1, null);
	f.seed(movie(6), 1);
	const original = f.mock.details;
	f.mock.details = (id) => (id <= 4 ? Promise.reject(new Error('offline')) : original(id));
	const first = await f.find(items, [movie(6)]);
	assert.equal(first.get(6).length, 5);
	assert.equal(f.writes.length, 0);
	assert.equal(f.charges.length, 0);
	assert.deepEqual(await f.find(items, [movie(6)]), first);
	assert.deepEqual(f.details.slice(5), ['/movie/5', '/movie/6']);
	clock.mock.mockImplementation(() => now + day);
	f.mock.details = (id) => (id === 1 ? { ...original(id), overview: 'changed' } : original(id));
	f.mock.embed = () => Promise.reject(new Error('AI offline'));
	assert.deepEqual(await f.find(items, [movie(6)]), first);
	assert.equal(f.charges.length, 1);
	assert.equal(f.saved.get(prefix + 'movie:1').checkedAt, undefined);
});

test('a shared slow history check yields to a newer candidate and never bills stale text', async () => {
	const f = fixture();
	f.seed(movie(1), 0, null);
	f.seed(movie(2), 1);
	f.seed(movie(3), 1, null);
	const started = Promise.withResolvers();
	const pending = Promise.withResolvers();
	const original = f.mock.details;
	f.mock.details = () => {
		started.resolve();
		return pending.promise;
	};
	const items = [movie(1), movie(3)];
	const slow = f.find(items, [movie(2)]);
	await started.promise;
	f.mock.details = (id) => (id === 1 ? { ...original(id), overview: 'newest' } : original(id));
	await f.find(items, [movie(2)]);
	await f.find([], items);
	pending.resolve({ ...original(1), overview: 'older' });
	assert.deepEqual(
		(await slow).get(2).map((item) => item.similarity),
		[1, 1],
	);
	assert.deepEqual(f.details, [
		'/movie/1',
		'/movie/3',
		'/movie/2',
		'/movie/1',
		'/movie/3',
		'/movie/2',
	]);
	assert.equal(f.charges.length, 1);
	assert.equal(f.charges[0].caller.platform, 'system');
	assert.equal(f.writes.length, 1);
});

test('cold and warm hits return the same top five, ratings and scores, excluding only the movie itself', async () => {
	const f = fixture();
	const items = [...history(7), { ...movie(7, 'tv'), rating: null }];
	for (const item of items) f.seed(item, item.type === 'tv' ? 1 : item.id / 7);
	const cold = await f.find(items, [movie(7)]);
	const warm = await f.find(items, [movie(7)]);
	assert.deepEqual(warm, cold);
	const expected = [items[7], items[5], items[4], items[3], items[2]];
	assert.equal(cold.get(7).length, expected.length);
	for (const [index, { similarity, ...item }] of cold.get(7).entries()) {
		assert.deepEqual(item, expected[index]);
		const v = item.id / 7;
		const score = (1 + 511 * v) / Math.sqrt(512 * (1 + 511 * v * v));
		assert.ok(Math.abs(similarity - score) < 1e-12);
	}
	assert.deepEqual(f.details, ['/movie/7', '/movie/7']);
	assert.deepEqual(f.reads, [items.map(({ type, id }) => prefix + type + ':' + id)]);
	assert.equal(f.charges.length, 0);
	assert.equal(f.writes.length, 0);
});

test('partial misses fetch and bill once per unique title, preserving caller and stored hash', async () => {
	const f = fixture();
	f.seed(movie(1), 1);
	f.saved.set('other-model:512:tv:1', f.saved.get(prefix + 'movie:1'));
	f.saved.set(prefix.replace(':512:', ':256:') + 'tv:1', f.saved.get(prefix + 'movie:1'));
	const items = [movie(1), movie(1, 'tv'), movie(1, 'tv')];
	const result = await f.find(items, [movie(2)]);
	assert.equal(result.get(2).length, items.length);
	assert.deepEqual(f.reads, [[prefix + 'movie:1', prefix + 'tv:1'], [prefix + 'movie:2']]);
	assert.deepEqual(f.details, ['/tv/1', '/movie/2']);
	assert.deepEqual(
		f.charges.map(({ caller, body }) => [caller.platform, caller.id, body.input.length]),
		[
			['discord', 'fixture', 1],
			['system', null, 1],
		],
	);
	assert.deepEqual(f.writes.map(Object.keys), [[prefix + 'tv:1'], [prefix + 'movie:2']]);
	const restarted = fixture();
	for (const [key, entry] of f.saved) restarted.saved.set(key, entry);
	assert.deepEqual(await restarted.find(items, [movie(2)]), result);
	assert.equal(restarted.charges.length, 0);
	assert.deepEqual(restarted.details, ['/movie/2']);
});

test('a candidate revalidates the same key used by history, including after a warm content change', async () => {
	const f = fixture();
	f.seed(movie(1), 1);
	f.seed(movie(2), 1);
	const original = f.mock.details;
	f.mock.details = (id) => ({ ...original(id), overview: 'new synopsis' });
	f.mock.embed = () => vector(0);
	const items = history(2);
	const first = await f.find(items, [movie(2)]);
	assert.ok(first.get(2)[0].similarity < 0.05);
	assert.deepEqual(await f.find(items, [movie(2)]), first);
	f.mock.details = original;
	f.mock.embed = () => vector(1);
	assert.equal((await f.find(items, [movie(2)])).get(2)[0].similarity, 1);
	assert.deepEqual(f.details, Array(3).fill('/movie/2'));
	assert.deepEqual(
		f.charges.map(({ caller }) => caller.platform),
		['system', 'system'],
	);
	assert.deepEqual(f.writes.map(Object.keys), [[prefix + 'movie:2'], [prefix + 'movie:2']]);
});

test('large histories page reads at 200, fetch only misses and keep the 64-title AI limit', async () => {
	const f = fixture();
	const items = history(1065);
	for (const item of items.slice(0, 1000)) f.seed(item, 0);
	f.seed(movie(2000), 1);
	const result = await f.find(items, [movie(2000)]);
	assert.deepEqual(
		result.get(2000).map((item) => item.id),
		[1001, 1002, 1003, 1004, 1005],
	);
	assert.deepEqual(
		f.reads.map((keys) => keys.length),
		[200, 200, 200, 200, 200, 65, 1],
	);
	assert.equal(f.details.length, 66);
	assert.deepEqual(
		f.charges.map(({ body }) => body.input.length),
		[64, 1],
	);
	assert.deepEqual(
		f.writes.map((batch) => Object.keys(batch).length),
		[64, 1],
	);
});

test('disconnects and invalid cache responses degrade without generating or overwriting vectors', async () => {
	const f = fixture(1);
	f.seed(movie(1), 1);
	const read = f.mock.read;
	for (const broken of [
		() => Promise.reject(new Error('simulated connection reset')),
		() => null,
		() => ({ [prefix + 'movie:1']: { hash: 'a'.repeat(16), vector: [1] } }),
	]) {
		f.mock.read = broken;
		assert.deepEqual(await f.find(history(2), [movie(3)]), new Map());
	}
	assert.equal(f.details.length, 0);
	assert.equal(f.charges.length, 0);
	assert.equal(f.writes.length, 0);
	f.mock.read = read;
	f.seed(movie(3), 1);
	const original = f.mock.details;
	f.mock.details = (id) => (id === 2 ? Promise.reject(new Error('offline')) : original(id));
	const result = await f.find(history(2), [movie(3)]);
	assert.deepEqual(result.get(3), [{ ...movie(1), similarity: 1 }]);
	assert.equal(f.charges.length, 0);
	f.mock.details = original;
	assert.equal((await f.find(history(2), [movie(3)])).get(3).length, 2);
	assert.equal(f.charges.length, 1);
});

test('a late history read cannot replace a refreshed candidate vector', async () => {
	const f = fixture();
	f.seed(movie(1), 0);
	f.seed(movie(2), 1);
	const read = f.mock.read;
	const pending = Promise.withResolvers();
	const entered = Promise.withResolvers();
	f.mock.read = async (keys) => {
		const snapshot = read(keys);
		f.mock.read = read;
		entered.resolve();
		await pending.promise;
		return snapshot;
	};
	const slow = f.find(history(1), [movie(2)]);
	await entered.promise;
	const original = f.mock.details;
	f.mock.details = (id) => (id === 1 ? { ...original(id), overview: 'changed' } : original(id));
	await f.find([], [movie(1)]);
	pending.resolve();
	assert.equal((await slow).get(2)[0].similarity, 1);
	assert.equal(f.charges.length, 1);
});

test('concurrent subscribers share pending paid work', async () => {
	const f = fixture();
	f.seed(movie(2), 1);
	const pending = Promise.withResolvers();
	f.mock.embed = () => pending.promise;
	const lookups = [f.find(history(1), [movie(2)]), f.find(history(1), [movie(2)])];
	await new Promise((resolve) => setImmediate(resolve));
	pending.resolve(vector(1));
	const [a, b] = await Promise.all(lookups);
	assert.deepEqual(a, b);
	assert.equal(a.get(2)[0].similarity, 1);
	assert.equal(f.charges.length, 1);
	assert.equal(f.writes.length, 1);
});

test('a completed batch is available while an unrelated later batch stalls and fails', async () => {
	const f = fixture();
	f.seed(movie(66), 1);
	const second = Promise.withResolvers();
	const started = Promise.withResolvers();
	f.mock.embed = () => {
		if (f.charges.length === 1) return vector(1);
		started.resolve();
		return second.promise;
	};
	const large = f.find(history(65), [movie(66)]);
	await started.promise;
	let ready = false;
	const small = f.find([movie(66)], [movie(1)]).then((result) => {
		ready = true;
		return result;
	});
	await new Promise((resolve) => setImmediate(resolve));
	const beforeFailure = ready;
	second.reject(new Error('second batch offline'));
	assert.deepEqual(await large, new Map());
	assert.equal(beforeFailure, true);
	assert.equal((await small).get(1)[0].id, 66);
	assert.equal(f.charges.length, 2);
});

test('a waiter rechecks a failed batch and requests its own missing vector', async () => {
	const f = fixture();
	f.seed(movie(2), 1);
	const first = Promise.withResolvers();
	f.mock.embed = () => (f.charges.length === 1 ? first.promise : vector(1));
	const a = f.find(history(1), [movie(2)]);
	const b = f.find(history(1), [movie(2)]);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(f.charges.length, 1);
	first.reject(new Error('first caller offline'));
	assert.deepEqual(await a, new Map());
	assert.equal((await b).get(2)[0].id, 1);
	assert.equal(f.charges.length, 2);
	assert.equal(f.writes.length, 1);
});
