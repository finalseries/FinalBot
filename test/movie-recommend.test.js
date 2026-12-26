const { test } = require('node:test');
const assert = require('node:assert/strict');

test('release reminders need current evidence, and only an unconfigured AI triggers rule scoring', async (t) => {
	const store = require('../services/movies/store.ts');
	const tmdb = require('../services/movies/tmdb.ts');
	const taste = require('../services/movies/taste.ts');
	const judge = require('../services/movies/judge.ts');
	judge.aiEnabled = true;
	const records = { 1: { title: 'Delayed', kind: 'upcoming', sentAt: '2020-01-01', releaseDate: '2020-01-02' } };
	const movies = [{ id: 1 }, { id: 2, title: 'Fresh' }];
	const nowPlayingIds = new Set();
	const client = { users: { fetch: async () => ({ send: async () => undefined }) } };
	t.mock.method(store, 'getSubscriber', async () => ({ region: 'TW', revision: 1 }));
	t.mock.method(store, 'userMovies', async () => records);
	t.mock.method(store, 'updateMovie', async (_, id, fields) => {
		records[id] = { ...records[id], ...fields };
		return records[id];
	});
	t.mock.method(tmdb, 'fetchRegionMovies', async () => ({ movies, nowPlayingIds }));
	t.mock.method(tmdb, 'fetchMovieDetails', async (id) => movies.find((item) => item.id === Number(id)));
	t.mock.method(taste, 'loadTaste', async () => ({ mean: 6, ratingByTmdb: new Map(), seenIds: new Set() }));
	t.mock.method(taste, 'scoreMovie', () => ({ score: 2, likedPeople: [], likedGenres: ['喜剧'] }));
	t.mock.method(taste, 'favouritePeople', () => []);
	t.mock.method(require('../services/movies/similar.ts'), 'findSimilarHistory', async () => new Map());
	t.mock.method(require('../services/movies/wikipedia.ts'), 'formatSentencesOrNone', async ({ id }) =>
		id === 2 ? { sentences: ['Released in IMAX.'], hash: 'imax' } : {});
	const extract = t.mock.method(judge, 'extractFormats', async () => ({ formats: ['IMAX'], filmedInImax: false }));
	t.mock.method(require('../services/movies/message.ts'), 'buildDigestMessages', (cards) => cards.length ? [{ cards, payload: {} }] : []);
	let failure = 'temporary';
	t.mock.method(judge, 'judgeCandidates', async () => { throw new Error('AI gateway request failed (HTTP 503: ' + failure + ').'); });
	const { runNow } = require('../services/movies/recommender.ts');
	await assert.rejects(runNow(client, 'u'), /temporary/);
	assert.equal(records[2], undefined);
	failure = 'admin 没有设定 ANTHROPIC_API_KEY';
	assert.deepEqual(await runNow(client, 'u'), { judged: 1, reminded: 0, recommended: 1 });
	assert.match(records[2].reason, /喜剧/);
	assert.equal(records[1].remindedAt, undefined);
	nowPlayingIds.add(1);
	assert.equal((await runNow(client, 'u')).reminded, 1);
	assert.ok(records[1].remindedAt);

	// AI is available again at release, with the same Wikipedia text as the rule-only run.
	nowPlayingIds.add(2);
	assert.equal((await runNow(client, 'u')).reminded, 1);
	assert.equal(extract.mock.callCount(), 1);
	assert.deepEqual(records[2].formats, ['IMAX']);
	assert.equal(records[2].formatsHash, 'imax');
});
