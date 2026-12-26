const { test } = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../services/adminApi.ts');
const { createPicks } = require('../services/picks.ts');

function setup(kind) {
	return createPicks(kind, { card: 'waiting' }, (card) => card, () => null);
}

test('movie and anime picks isolate cards, filters, menus and action endpoints', async (t) => {
	const calls = [];
	t.mock.method(admin, 'movieRequest', async (method, path, body) => {
		calls.push([method, path, body]);
		return { pickId: 'same', title: path };
	});
	const movie = setup('movie');
	const anime = setup('anime');
	await movie.recommend('u', { genre: 1 }, assert.fail);
	const interaction = { deferUpdate: async () => undefined, editReply: async () => undefined, message: { id: 'new' } };
	await anime.nextPick(interaction, 'u', { genre: 2 }, 'old');
	assert.equal(anime.saved.get('same').card.messageId, 'new');
	assert.deepEqual(calls, [['POST', '/picks/u', { genre: 1 }], ['POST', '/anime-picks/u', { genre: 2, skip: 'old' }]]);
	for (const [picks, genre, prefix, base] of [[movie, 1, 'pick', '/picks'], [anime, 2, 'apick', '/anime-picks']]) {
		const saved = picks.saved.get('same');
		assert.equal(saved.filters.genre, genre);
		assert.equal(saved.card.title, base + '/u');
		const ids = picks.ratingMenu('same', 'u').map((row) => row.toJSON().components[0].custom_id);
		assert.deepEqual(ids, [prefix + ':rate:same:u', prefix + ':cancelrate:same:u']);
		await picks.markWatched('u', 'a/b', 8);
		assert.deepEqual(calls.at(-1), ['POST', base + '/u/a%2Fb/watched', { rating: 8 }]);
	}
});

test('a timed-out anime pick recovers mode, quota and reason from the right list', async (t) => {
	t.mock.method(admin, 'movieRequest', async (method, path) => {
		assert.equal(path, '/anime-picks/42');
		if (method === 'POST') throw new Error('timeout');
		const shownAt = new Date().toISOString().slice(0, -1);
		return { picks: [{ pickId: 'p', card: { title: 'A' }, modeLabel: '续作', reason: 'R', shownAt }], remainingToday: 1, bonus: 2 };
	});
	const picks = setup('anime');
	const { payload: card } = await picks.recommend('42', {}, assert.fail);
	assert.deepEqual([card.title, card.modeLabel, card.reason, card.remainingToday, card.bonusLeft], ['A', '续作', 'R', 1, 2]);
});

test('a late progress request cannot edit an already returned card', async (t) => {
	const pick = Promise.withResolvers();
	const status = Promise.withResolvers();
	t.mock.method(admin, 'movieRequest', (method) => method === 'POST' ? pick.promise : status.promise);
	let poll;
	t.mock.method(global, 'setTimeout', (fn) => { poll = fn; });
	const show = t.mock.fn(async () => undefined);
	const result = setup('movie').recommend('42', {}, show);
	const polling = poll();
	pick.resolve({ pickId: 'p' });
	assert.equal((await result).pickId, 'p');
	status.resolve({ stage: 'card' });
	await polling;
	assert.equal(show.mock.callCount(), 0);
});
