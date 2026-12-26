const { test, mock } = require('node:test');
const assert = require('node:assert/strict');

// Keep the real command, scheduler and TMDB request flow in this test process.
const request = mock.fn(async (method, path, body) => {
	if (path === '/sources/tmdb') {
		if (body.path === '/movie/1') return { status: 200, body: { id: 1, title: 'Test' } };
		return { status: 200, body: { results: [{ id: 1 }], total_pages: 1 } };
	}
	if (path.startsWith('/records/')) return {};
	throw new Error(`Unexpected request: ${method} ${path}`);
});
require.cache[require.resolve('../services/adminApi.ts')] = {
	loaded: true,
	exports: { adminApiEnabled: true, movieRequest: request },
};
const store = require('../services/movies/store.ts');
const taste = require('../services/movies/taste.ts');
const profile = { mean: 7, seenIds: new Set([1]), ratingByTmdb: new Map() };
const loadTaste = mock.method(taste, 'loadTaste', async () => profile);
const { runDaily, runNow } = require('../services/movies/recommender.ts');
const movie = require('../commands/utility/movie.ts');

const client = { users: { fetch: async (id) => ({ username: id }) } };
const result = { recommended: 0, reminded: 0, judged: 0 };
const subscriber = { userId: 'a', traktUser: 'test', region: 'TW', revision: 1 };

test.beforeEach((t) => {
	request.mock.resetCalls();
	loadTaste.mock.resetCalls();
	t.mock.method(store, 'listSubscribers', async () => [subscriber]);
	t.mock.method(store, 'getSubscriber', async (userId) => ({ ...subscriber, userId }));
});

function tmdbPaths() {
	return request.mock.calls
		.filter(({ arguments: args }) => args[1] === '/sources/tmdb')
		.map(({ arguments: args }) => args[2].path);
}

async function pauseRun(t, run = runDaily) {
	const entered = Promise.withResolvers();
	const release = Promise.withResolvers();
	loadTaste.mock.mockImplementationOnce(async () => {
		entered.resolve();
		await release.promise;
		return profile;
	});
	const pending = run(client, 'a');
	const finish = () => {
		release.resolve();
		return pending;
	};
	t.after(finish);
	await Promise.race([
		entered.promise,
		pending.then(() => assert.fail('Run ended before loadTaste')),
	]);
	return finish;
}

test('a daily run skips redundant manual requests only for its active user', async (t) => {
	const finish = await pauseRun(t);
	const paths = ['/movie/now_playing', '/movie/upcoming', '/movie/1'];
	assert.deepEqual(tmdbPaths(), paths);
	assert.equal(await runNow(client, 'a'), null);
	assert.deepEqual(tmdbPaths(), paths);
	assert.deepEqual(await runNow(client, 'b'), result);
	assert.deepEqual(tmdbPaths(), [...paths, ...paths]);
	await finish();
	store.getSubscriber.mock.mockImplementationOnce(async () => ({
		...subscriber,
		region: 'JP',
		revision: 2,
	}));
	request.mock.resetCalls();
	assert.deepEqual(await runNow(client, 'a'), result);
	assert.equal(request.mock.calls[0].arguments[2].params.region, 'JP');
	assert.deepEqual(
		loadTaste.mock.calls.map((call) => call.arguments[0]),
		['a', 'b', 'a'],
	);
});

test('a busy user still needs an active subscription and a working lookup', async (t) => {
	const finish = await pauseRun(t, runNow);
	store.getSubscriber.mock.mockImplementationOnce(async () => null);
	await assert.rejects(runNow(client, 'a'), /subscription is no longer active/);
	store.getSubscriber.mock.mockImplementationOnce(async () => {
		throw new Error('disconnected');
	});
	await assert.rejects(runNow(client, 'a'), /disconnected/);
	assert.equal(tmdbPaths().length, 3);
	assert.equal(await runNow(client, 'a'), null);
	assert.deepEqual(await finish(), result);
	assert.equal(tmdbPaths().length, 3);
});

test('a failed run releases the user for the next check', async () => {
	loadTaste.mock.mockImplementationOnce(async () => {
		throw new Error('disconnected');
	});
	await assert.rejects(runNow(client, 'a'), /disconnected/);
	assert.deepEqual(await runNow(client, 'a'), result);
	assert.equal(tmdbPaths().length, 6);
});

test('runGuarded rechecks when another run starts during region loading', async (t) => {
	const listing = Promise.withResolvers();
	const started = Promise.withResolvers();
	request.mock.mockImplementationOnce(async () => {
		started.resolve();
		return listing.promise;
	});
	const slow = runNow(client, 'a');
	await started.promise;
	await pauseRun(t);
	listing.resolve({ status: 200, body: { results: [], total_pages: 1 } });
	assert.equal(await slow, null);
	assert.equal(loadTaste.mock.callCount(), 1);
});

test('/movie check reports the daily run in progress and keeps its cooldown', async (t) => {
	const finish = await pauseRun(t);
	const replies = [];
	const interaction = {
		client,
		user: { id: 'a' },
		options: { getSubcommand: () => 'check' },
		deferReply: async () => undefined,
		editReply: async (text) => replies.push(text),
	};
	await movie.execute(interaction);
	assert.match(replies.at(-1), /上一次检查还在进行中/);
	await finish();
	await movie.execute(interaction);
	assert.match(replies.at(-1), /刚检查过，10 分钟后再试/);
	assert.equal(tmdbPaths().length, 3);
});
