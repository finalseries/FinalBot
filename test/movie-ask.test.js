const { test } = require('node:test');
const assert = require('node:assert/strict');

test('concurrent asks share one response and reserve the daily quota before progress is sent', async (t) => {
	process.env.MOVIE_ASK_PER_DAY = '1';
	const store = require('../services/movies/store.ts');
	const tmdb = require('../services/movies/tmdb.ts');
	const claude = require('../services/movies/claude.ts');
	claude.aiEnabled = true;
	t.mock.method(store, 'userMovies', async () => ({}));
	t.mock.method(store, 'getSubscriber', async () => ({ userId: 'u' }));
	t.mock.method(tmdb, 'fetchMovieDetails', async (id) => ({ id, title: 'Film', belongs_to_collection: { id: 42, name: 'Saga' } }));
	t.mock.method(tmdb, 'fetchCollection', async () => { throw new Error('offline'); });
	t.mock.method(tmdb, 'fetchReviews', async () => []);
	t.mock.method(tmdb, 'directors', () => []);
	t.mock.method(tmdb, 'topCast', () => []);
	const taste = require('../services/movies/taste.ts');
	t.mock.method(taste, 'loadTaste', async () => ({}));
	t.mock.method(taste, 'describeTaste', () => '');
	t.mock.method(require('../services/movies/similar.ts'), 'findSimilarHistory', async () => new Map());
	t.mock.method(require('../services/movies/wikipedia.ts'), 'fetchArticleSections', async () => ({}));
	const ai = t.mock.method(claude, 'callText', async () => 'one answer');
	const { handleAskButton } = require('../services/movies/ask.ts');
	async function ask(id) {
		const replies = [];
		await handleAskButton({
			user: { id: 'u', displayAvatarURL: () => '' },
			deferReply: async () => undefined,
			editReply: async (reply) => replies.push(reply.content ?? reply),
		}, id, { title: 'Film' });
		return replies.at(-1);
	}
	const [first, second, blocked] = await Promise.all([ask(1), ask(1), ask(2)]);
	assert.match(first, /one answer/);
	assert.equal(second, first);
	assert.match(blocked, /明天/);
	assert.equal(await ask(1), first);
	assert.equal(ai.mock.callCount(), 1);
	assert.match(ai.mock.calls[0].arguments[0].prompt, /属于「Saga」系列，暂无其他作品的资料/);
	t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
	t.mock.timers.tick(24 * 60 * 60 * 1000);
	assert.equal(await ask(1), first);
	assert.equal(ai.mock.callCount(), 2);
});
