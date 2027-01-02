const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate } = require('node:timers/promises');
const store = require('../services/movies/store.ts');
const tmdb = require('../services/movies/tmdb.ts');

// These imports are destructured by the recommender. Skip subscriber work by default.
process.env.MOVIE_TIMEZONE = 'America/Los_Angeles';
const taste = mock.method(require('../services/movies/taste.ts'), 'loadTaste', async () => null);
const digest = mock.method(
	require('../services/movies/message.ts'),
	'buildDigestMessages',
	() => [],
);
const { runDaily, runNow } = require('../services/movies/recommender.ts');
const client = { users: { fetch: async (username) => ({ username }) } };

function fixture(t, lists, fetch = async (id) => ({ id })) {
	const subscribers = Object.keys(lists).map((region) => ({ region, userId: region }));
	t.mock.method(store, 'listSubscribers', async () => subscribers);
	const regions = t.mock.method(tmdb, 'fetchRegionMovies', async (region) => ({
		movies: lists[region].map((id) => ({ id })),
		nowPlayingIds: new Set(),
	}));
	const details = t.mock.method(tmdb, 'fetchMovieDetails', fetch);
	return { regions, details };
}

test('daily lists overlap partially or not at all, with fresh details on each run and command', async (t) => {
	const { regions, details } = fixture(t, { TW: [1, 2], HK: [2, 3], JP: [4] });
	await runDaily(client);
	await runNow(client, 'manual', { region: 'TW' });
	await runDaily(client);
	assert.equal(regions.mock.callCount(), 7);
	assert.deepEqual(
		details.mock.calls.map(({ arguments: [id] }) => id),
		[1, 2, 3, 4, 1, 2, 1, 2, 3, 4],
	);
});

test('disjoint regions fetch every ID, even when a manual check overlaps the daily run', async (t) => {
	const { details } = fixture(t, { TW: [1, 2], HK: [3, 4] });
	t.mock.method(client.users, 'fetch', async (username) => {
		if (username === 'TW') await runNow(client, 'manual', { region: 'TW' });
		return { username };
	});
	await runDaily(client);
	assert.deepEqual(
		details.mock.calls.map(({ arguments: [id] }) => id),
		[1, 2, 1, 2, 3, 4],
	);
});

test('one region shares its list across subscribers without serializing details', async (t) => {
	const serialize = t.mock.fn(() => ({}));
	const { regions, details } = fixture(t, { TW: [1] }, async (id) => ({ id, toJSON: serialize }));
	store.listSubscribers.mock.mockImplementation(async () => [
		{ region: 'TW', userId: 'a' },
		{ region: 'TW', userId: 'b' },
	]);
	await runDaily(client);
	assert.equal(regions.mock.callCount(), 1);
	assert.equal(details.mock.callCount(), 1);
	assert.equal(serialize.mock.callCount(), 0);
});

test('slow requests stay within four workers and a disconnect retries in the next region', async (t) => {
	const ids = [1, 2, 3, 4, 5, 6];
	let active = 0;
	let peak = 0;
	let attempts = 0;
	const { details } = fixture(t, { TW: ids, HK: ids, JP: ids }, async (id) => {
		peak = Math.max(peak, ++active);
		await setImmediate();
		active--;
		if (id === 2 && ++attempts === 1) throw new Error('offline');
		return { id };
	});
	await runDaily(client);
	assert.equal(peak, 4);
	assert.equal(attempts, 2);
	assert.equal(details.mock.callCount(), 7);
});

test('the cache bounds both entry count and size, and hits do not extend freshness', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 6, 1) });
	const ids = Array.from({ length: 130 }, (_, i) => i + 1);
	const { details } = fixture(t, { TW: ids, HK: ids, JP: ids }, async (id) => ({
		id,
		title: id === 1 ? 'x'.repeat(65536) : 'Film',
	}));
	t.mock.method(client.users, 'fetch', async () => {
		t.mock.timers.tick(150000);
		return {};
	});
	await runDaily(client);
	const calls = details.mock.calls.map(({ arguments: [id] }) => id);
	// Only the oversized and overflow entries miss after 2.5 minutes. All expire at 5.
	assert.deepEqual(calls, [...ids, 1, 130, ...ids]);
});

test('each region uses its own dates and listing across local midnight, with isolated nested data', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-07-02T06:59:59Z') });
	const dates = (region, ...days) => ({
		iso_3166_1: region,
		release_dates: days.map((release_date) => ({ type: 3, release_date })),
	});
	const { regions, details } = fixture(t, { TW: [1], HK: [1], JP: [1] }, async (id) => ({
		id,
		release_dates: {
			results: [
				dates('TW', '2026-07-02'),
				dates('HK', '2014-01-01', '2026-07-02'),
				dates('JP', '2026-07-10'),
			],
		},
	}));
	regions.mock.mockImplementation(async (region) => ({
		movies: [{ id: 1 }],
		nowPlayingIds: new Set(region === 'JP' ? [1] : []),
	}));
	t.mock.method(store, 'userMovies', async () => ({ 1: { decision: 'recommend' } }));
	const observed = [];
	taste.mock.mockImplementation(async () => ({ seenIds: new Set(), ratingByTmdb: new Map() }));
	digest.mock.mockImplementation(([{ entry }], day, region) => {
		observed.push([region, day, entry.releaseDate, entry.rereleaseYear, entry.kind]);
		entry.details.release_dates.results.length = 0;
		t.mock.timers.tick(1000);
		return [];
	});
	t.after(() => {
		taste.mock.mockImplementation(async () => null);
		digest.mock.mockImplementation(() => []);
	});
	await runDaily(client);
	assert.equal(details.mock.callCount(), 1);
	assert.deepEqual(observed, [
		['TW', '2026-07-01', '2026-07-02', null, 'upcoming'],
		['HK', '2026-07-02', '2026-07-02', '2014', 'now'],
		['JP', '2026-07-02', '2026-07-10', null, 'now'],
	]);
});
