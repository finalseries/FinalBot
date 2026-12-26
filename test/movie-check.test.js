const { test } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../services/movies/store.ts');
const tmdb = require('../services/movies/tmdb.ts');

test('a busy movie check costs no cooldown, and an unknown command never cancels a subscription', async (t) => {
	const unsubscribe = t.mock.method(store, 'unsubscribe', async () => undefined);
	const lookup = t.mock.method(store, 'getSubscriber', async () => ({ region: 'TW' }));
	const gate = Promise.withResolvers();
	const fetch = t.mock.method(tmdb, 'fetchRegionMovies', async () => {
		await gate.promise;
		return { movies: [], nowPlayingIds: new Set() };
	});
	t.mock.method(require('../services/movies/taste.ts'), 'loadTaste', async () => null);
	const { runNow } = require('../services/movies/recommender.ts');
	const command = require('../commands/utility/movie.ts');
	const client = { users: { fetch: async () => null } };
	async function run(sub) {
		const replies = [];
		await command.execute({
			client, user: { id: 'u' }, options: { getSubcommand: () => sub },
			deferReply: async () => undefined,
			editReply: async (text) => replies.push(text),
		});
		return replies.at(-1);
	}
	assert.match(await run('old-name'), /更新/);
	assert.equal(unsubscribe.mock.callCount(), 0);

	lookup.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
	await assert.rejects(run('check'), /offline/);
	lookup.mock.mockImplementationOnce(async () => null);
	assert.match(await run('check'), /还没有订阅/);

	const running = runNow(client, 'u');
	await new Promise((resolve) => setImmediate(resolve));
	assert.match(await run('check'), /进行中/);
	assert.equal(fetch.mock.callCount(), 1);
	gate.resolve();
	await running;
	assert.match(await run('check'), /检查完成/);
	assert.match(await run('check'), /刚检查过/);
	assert.equal(fetch.mock.callCount(), 2);
	await run('unsubscribe');
	assert.equal(unsubscribe.mock.callCount(), 1);
});
