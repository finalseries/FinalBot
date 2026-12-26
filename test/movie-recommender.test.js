const assert = require('node:assert/strict');
const test = require('node:test');

function stub(name, exports) {
	const filename = require.resolve(name === 'discord.js' ? name : `../services/${name}.ts`);
	require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

const client = { users: { fetch: async () => null } };
const movies = {
	1: { decision: 'recommend' },
	2: { decision: 'recommend' },
	3: { sentKind: 'now', sentAt: '2025-03-09T05:00:00Z' },
	4: { sentKind: 'upcoming', sentAt: '2025-03-09T04:59:59.999Z' },
	5: { sentKind: 'upcoming', sentAt: 'invalid' },
	6: { sentKind: 'rewatch', sentAt: '2025-03-09T05:00:00Z' },
};
const digests = [];
stub('discord.js', {});
stub('movies/store', {
	getSubscriber: async () => ({ region: 'US', traktUser: 'test' }),
	withSubscription: (_, fn) => fn(),
	userMovies: async () => movies,
});
stub('movies/tmdb', {
	fetchRegionMovies: async () => ({
		movies: [{ id: 1 }, { id: 2 }],
		nowPlayingIds: new Set([1]),
	}),
	fetchMovieDetails: async (id) => ({ id }),
	regionReleaseDate: () => null,
	rereleaseOf: () => null,
});
stub('movies/taste', {
	loadTaste: async () => ({ mean: 7, seenIds: new Set(), ratingByTmdb: new Map() }),
});
stub('movies/message', {
	buildDigestMessages(cards, date) {
		digests.push({ date, ids: cards.map((card) => card.id) });
		return [];
	},
});
stub('aiUsage', { withAiCaller: (_, fn) => fn() });
for (const name of ['trakt', 'judge', 'similar', 'wikipedia', 'ask']) stub(`movies/${name}`, {});

function loadRecommender(timeZone) {
	process.env.MOVIE_TIMEZONE = timeZone;
	process.env.MOVIE_MAX_PER_DAY = '1';
	delete require.cache[require.resolve('../services/movies/recommender.ts')];
	return require('../services/movies/recommender.ts');
}

test('daily quotas reset at local midnight after a 23-hour day and ignore invalid timestamps', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-03-10T03:59:59.999Z') });
	const formatter = t.mock.method(Intl, 'DateTimeFormat');
	const { runNow } = loadRecommender('America/New_York');
	assert.equal(formatter.mock.callCount(), 0);
	await runNow(client, 'test');
	t.mock.timers.tick(1);
	await runNow(client, 'test');
	assert.equal(formatter.mock.callCount(), 1);
	assert.deepEqual(digests, [
		{ date: '2025-03-09', ids: [2] },
		{ date: '2025-03-10', ids: [1, 2] },
	]);
});

test('an invalid movie time zone fails on use, not when loading the module', async () => {
	const { runNow } = loadRecommender('Invalid/Zone');
	await assert.rejects(runNow(client, 'test'), RangeError);
});
