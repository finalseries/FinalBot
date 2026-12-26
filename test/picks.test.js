const { test } = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../services/adminApi.ts');
const { createPicks } = require('../services/picks.ts');

function setup(kind) {
	return createPicks(kind, { card: 'waiting' }, (card, filters, ownerId, chosen) => ({ ...card, chosen }), () => null, [() => 'rate']);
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

test('timed-out requests never claim a previous or ambiguous recommendation', async (t) => {
	const row = (pickId, age) => ({ pickId, card: {}, shownAt: new Date(Date.now() - age).toISOString().slice(0, -1) });
	let rows = [row('old', 30000)];
	t.mock.method(admin, 'movieRequest', async (method) => {
		if (method === 'POST') throw new Error('timeout');
		return { picks: rows };
	});
	const picks = setup('movie');
	await assert.rejects(picks.recommend('42', {}, assert.fail), /timeout/);
	rows = [row('a', 0), row('b', 0)];
	await assert.rejects(picks.recommend('42', {}, assert.fail), /timeout/);
	assert.equal(picks.saved.size, 0);
});

test('rating a pick redraws it, but a stale rating menu cannot overwrite its replacement', async (t) => {
	const edits = [];
	const card = { id: 'message', edit: async (data) => edits.push(data) };
	const result = { remainingToday: 1, title: 'A', showRating: 8 };
	t.mock.method(admin, 'movieRequest', async (_, path) =>
		path.endsWith('/42') ? { pickId: 'new', title: 'B' } : result);
	for (const [kind, prefix] of [['movie', 'pick'], ['anime', 'apick']]) {
		const picks = setup(kind);
		picks.saved.set('old', { card: { pickId: 'old', messageId: 'message', title: 'A' }, filters: {} });
		const replies = [];
		const interaction = {
			user: { id: '42' }, isStringSelectMenu: () => true, values: ['8'],
			deferUpdate: async () => undefined, editReply: async (reply) => replies.push(reply),
			message: { id: 'menu', content: '', channel: { messages: { fetch: async () => card } } },
		};
		const press = (action) => picks.handleInteraction({ ...interaction, customId: prefix + ':' + action + ':old:42' });
		await press('rate');
		assert.equal(edits.at(-1).chosen, 'seen');
		assert.equal(edits.at(-1).remainingToday, 1);
		await press('unrate');
		assert.equal(edits.at(-1).chosen, null);
		const count = edits.length;
		const gate = Promise.withResolvers();
		interaction.message.channel.messages.fetch = () => gate.promise;
		const late = press('rate');
		await new Promise((resolve) => setImmediate(resolve));
		await picks.nextPick({ ...interaction, message: card }, '42', {}, 'old');
		assert.equal(replies.at(-1).title, 'B');
		gate.resolve(card);
		await late;
		await press('unrate');
		assert.equal(edits.length, count);
	}
});

test('a slow rating redraw cannot restore the rating and quota after unrating', async (t) => {
	const picks = setup('movie');
	picks.saved.set('old', { card: { pickId: 'old', messageId: 'message' }, filters: {} });
	t.mock.method(admin, 'movieRequest', async (_, path) => ({ remainingToday: path.endsWith('/unrate') ? 0 : 1 }));
	const edits = [];
	const card = { edit: async (data) => edits.push([data.chosen, data.remainingToday]) };
	const started = Promise.withResolvers();
	const gate = Promise.withResolvers();
	const press = (action, fetch) => picks.handleInteraction({
		customId: 'pick:' + action + ':old:42', user: { id: '42' },
		isStringSelectMenu: () => action === 'rate', values: ['8'],
		message: { content: '', channel: { messages: { fetch } } },
		deferUpdate: async () => undefined, editReply: async () => undefined,
	});
	const rating = press('rate', () => {
		started.resolve();
		return gate.promise;
	});
	await started.promise;
	await press('unrate', async () => card);
	gate.resolve(card);
	await rating;
	assert.deepEqual(edits, [[null, 0]]);
	assert.equal(picks.saved.get('old').card.remainingToday, 0);
});

test('a rating edit already in flight finishes before a replacement is posted', async (t) => {
	const picks = setup('movie');
	picks.saved.set('old', { card: { pickId: 'old', messageId: 'message' }, filters: {} });
	t.mock.method(admin, 'movieRequest', async () => ({ pickId: 'new', title: 'B' }));
	const gate = Promise.withResolvers();
	const started = Promise.withResolvers();
	const edits = [];
	const card = { id: 'message', edit: async () => {
		started.resolve();
		await gate.promise;
		edits.push('old');
	} };
	const interaction = {
		customId: 'pick:unrate:old:42', user: { id: '42' },
		message: { channel: { messages: { fetch: async () => card } } },
		deferUpdate: async () => undefined,
		editReply: async (payload) => { if (payload.pickId) edits.push(payload.pickId); },
	};
	const removing = picks.handleInteraction(interaction);
	await started.promise;
	const next = picks.nextPick({ ...interaction, message: card }, '42', {}, 'old');
	await new Promise((resolve) => setImmediate(resolve));
	gate.resolve();
	await Promise.all([removing, next]);
	assert.deepEqual(edits, ['old', 'new']);
});
