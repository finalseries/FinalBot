const { test } = require('node:test');
const assert = require('node:assert/strict');

test('a cold start reuses stored history vectors and refreshes only the new movie', async (t) => {
	const ai = require('../services/aiUsage.ts');
	ai.aiEnabled = true;
	const store = require('../services/movies/store.ts');
	const reads = [];
	const vector = Array(512).fill(1);
	t.mock.method(store, 'readCache', async (_, keys) => {
		reads.push(keys);
		return keys[0].endsWith(':movie:1') ? { [keys[0]]: { hash: 'a'.repeat(16), vector } } : {};
	});
	t.mock.method(store, 'writeCache', async () => undefined);
	const details = t.mock.method(require('../services/movies/tmdb.ts'), 'fetchEnglishDetails', async () => ({ title: 'New' }));
	t.mock.method(ai, 'callAi', async () => ({ status: 200, body: { data: [{ index: 0, embedding: vector }] } }));
	const { findSimilarHistory } = require('../services/movies/similar.ts');
	const historyItems = [{ id: 1, type: 'movie', title: 'Old' }];
	const result = await findSimilarHistory({ historyItems }, [{ id: 2 }]);
	assert.equal(result.get(2)[0].title, 'Old');
	assert.equal(reads.length, 2);
	assert.deepEqual(details.mock.calls.map((call) => call.arguments), [['movie', 2]]);
});
