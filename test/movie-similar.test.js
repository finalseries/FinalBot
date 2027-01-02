const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, history, movie, prefix, vector } = require('./helpers/movie-history.js');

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
		() => [],
		() => ({ [prefix + 'movie:1']: null }),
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

for (const users of [1, 20]) {
	test(`20 concurrent lookups by ${users} user(s) share paid work but keep their ratings`, async () => {
		const f = fixture();
		const pending = Promise.withResolvers();
		f.mock.embed = () => pending.promise;
		const lookups = Array.from({ length: 20 }, (_, i) => {
			const items = history(6);
			items[0].rating = (i % 10) + 1;
			return f.find(items, [movie(7)], 'user' + (i % users));
		});
		await new Promise((resolve) => setImmediate(resolve));
		pending.resolve(vector(1));
		const results = await Promise.all(lookups);
		for (const [index, result] of results.entries()) {
			const top = result.get(7);
			assert.deepEqual(
				top.map((item) => item.id),
				[1, 2, 3, 4, 5],
			);
			assert.equal(top[0].rating, (index % 10) + 1);
		}
		assert.deepEqual(
			f.charges.map(({ caller, body }) => [caller.platform, caller.id, body.input.length]),
			[
				['discord', 'user0', 6],
				['system', null, 1],
			],
		);
		assert.equal(f.writes.length, 2);
	});
}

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
	const a = f.find(history(1), [movie(2)], 'first');
	const b = f.find(history(1), [movie(2)], 'second');
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(f.charges.length, 1);
	first.reject(new Error('first caller offline'));
	assert.deepEqual(await a, new Map());
	assert.equal((await b).get(2)[0].id, 1);
	assert.deepEqual(
		f.charges.map(({ caller }) => caller.id),
		['first', 'second'],
	);
	assert.equal(f.writes.length, 1);
});
