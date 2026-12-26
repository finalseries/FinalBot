const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');

// Exercise the real card builders without loading admin, AI or the Discord client.
function stub(name, exports) {
	const filename = require.resolve(`../services/${name}.ts`);
	require.cache[filename] = { filename, exports, loaded: true };
}

let request;
stub('adminApi', { movieRequest: (...args) => request(...args) });
stub('movies/ask', {});
stub('movies/claude', { aiEnabled: false });

const card = {
	pickId: '1',
	title: 'Example',
	mode: 'test',
	remainingToday: 1,
	tmdbId: 1,
	anilistId: 1,
	links: { anilist: 'https://example.invalid/anime' },
};

function start(t, recommend, path, { read, show, list } = {}) {
	t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
	const pick = Promise.withResolvers();
	const progress = mock.fn(read ?? (async () => ({ stage: 'card' })));
	const display = mock.fn(show ?? (async () => undefined));
	const requests = [];
	request = async (method, route) => {
		requests.push([method, route]);
		if (method === 'POST') return pick.promise;
		if (route === `${path}/progress`) return progress();
		if (route === path) return list();
		assert.fail(route);
	};
	let result;
	recommend('42', {}, show === null ? undefined : display).then(
		(value) => {
			result = value;
		},
		(error) => {
			result = error;
		},
	);
	async function tick(ms) {
		t.mock.timers.tick(ms);
		await flush();
	}
	return { pick, progress, display, requests, result: () => result, tick };
}

for (const [kind, path, fallback] of [
	['movies', '/picks/42', '⏳ 正在挑片…'],
	['anime', '/anime-picks/42', '⏳ 正在挑一部…'],
]) {
	const { recommend } = require(`../services/${kind}/picks.ts`);
	for (const fails of [false, true]) {
		const outcome = fails ? 'failure' : 'success';
		const error = new Error('connection reset');
		const finish = (pick) => (fails ? pick.reject(error) : pick.resolve(card));
		const verify = (result) => {
			if (fails) assert.equal(result, error);
			else assert.equal(result?.pickId, card.pickId);
		};

		test(`${kind}: fast ${outcome} cancels the wait`, async (t) => {
			const { pick, result, tick, requests, display } = start(t, recommend, path);
			const clear = t.mock.method(global, 'clearTimeout');
			await tick(50);
			finish(pick);
			await flush();
			verify(result());
			assert.equal(clear.mock.callCount(), 1);
			await tick(5000);
			assert.deepEqual(requests, [['POST', path]]);
			assert.equal(display.mock.callCount(), 0);
		});

		test(`${kind}: ${outcome} leaves a slow progress read behind`, async (t) => {
			const slow = Promise.withResolvers();
			const { pick, result, tick, progress, display } = start(t, recommend, path, {
				read: () => slow.promise,
			});
			await tick(2500);
			assert.equal(progress.mock.callCount(), 1);
			await tick(100);
			finish(pick);
			await flush();
			verify(result());
			if (fails) slow.reject(new Error('offline'));
			else slow.resolve({ stage: 'lists' });
			await flush();
			await tick(5000);
			assert.equal(display.mock.callCount(), 0);
			assert.equal(progress.mock.callCount(), 1);
		});

		test(`${kind}: ${outcome} waits for an active reply edit`, async (t) => {
			const edit = Promise.withResolvers();
			const { pick, result, tick, progress, display } = start(t, recommend, path, {
				show: () => edit.promise,
			});
			await tick(2500);
			assert.equal(display.mock.callCount(), 1);
			finish(pick);
			await tick(5000);
			assert.equal(result(), undefined);
			if (fails) edit.reject(new Error('disconnected'));
			else edit.resolve();
			await flush();
			verify(result());
			await tick(5000);
			assert.equal(progress.mock.callCount(), 1);
		});
	}

	test(`${kind}: stage failures fall back, deduplicate and keep polling`, async (t) => {
		const { pick, result, tick, progress, display } = start(t, recommend, path, {
			read: async () => {
				throw new Error('offline');
			},
		});
		await tick(2499);
		assert.equal(progress.mock.callCount(), 0);
		await tick(1);
		assert.equal(display.mock.calls[0].arguments[0], fallback);
		await tick(2500);
		assert.equal(display.mock.callCount(), 1);
		progress.mock.mockImplementation(async () => ({ stage: 'profile' }));
		await tick(2500);
		assert.match(display.mock.calls[1].arguments[0], /口味/);
		await tick(2500);
		assert.match(display.mock.calls[2].arguments[0], /\(10 秒\)$/);
		pick.resolve(card);
		await flush();
		assert.equal(result()?.pickId, card.pickId);
	});

	test(`${kind}: no display callback skips polling`, async (t) => {
		const { pick, result, tick, requests } = start(t, recommend, path, { show: null });
		await tick(5000);
		pick.resolve(card);
		await flush();
		assert.equal(result()?.pickId, card.pickId);
		assert.deepEqual(requests, [['POST', path]]);
	});

	test(`${kind}: timeout recovers a fresh pick without another interval`, async (t) => {
		const { pick, result, requests } = start(t, recommend, path, {
			list: () => {
				const shownAt = new Date().toISOString().slice(0, -1);
				return {
					picks: [{ card, mode: card.mode, pickId: 'recovered', shownAt }],
					remainingToday: 1,
				};
			},
		});
		pick.reject(new Error('timeout'));
		await flush();
		assert.equal(result()?.pickId, 'recovered');
		assert.deepEqual(requests, [
			['POST', path],
			['GET', path],
		]);
	});

	test(`${kind}: failed recovery preserves the original timeout`, async (t) => {
		const { pick, result } = start(t, recommend, path, {
			list: async () => {
				throw new Error('offline');
			},
		});
		const timeout = new Error('timeout');
		pick.reject(timeout);
		await flush();
		assert.equal(result(), timeout);
	});
}
