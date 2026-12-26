const { test } = require('node:test');
const assert = require('node:assert/strict');

// Substitute the exchange module before loading the portfolio service. No network or real keys.
process.env.PIONEX_API_KEY = 'test';
process.env.PIONEX_SECRET = 'test';
const modulePath = require.resolve('ccxt');
const exchanges = {};
require.cache[modulePath] = { id: modulePath, filename: modulePath, loaded: true, exports: exchanges };
const { getPortfolioSnapshot } = require('../services/portfolio.ts');

function fixture(t, failFirstLoad = false) {
	const loads = [];
	for (const name of ['binance', 'bybit']) {
		exchanges[name] = class {
			async loadMarkets() {
				loads.push(name);
				if (failFirstLoad && loads.length === 1) throw new Error('market data unavailable');
			}
			async fetchBalance({ type } = {}) {
				return { total: { USDT: type === 'funding' ? 2 : type === 'delivery' ? 3 : 1 } };
			}
			async fetchPositions() {
				return [{ contracts: 1, markPrice: 4 }];
			}
			async privateGetV5EarnPosition() {
				return { result: { list: [{ coin: 'USDT', amount: 5 }] } };
			}
			async sapiGetSimpleEarnFlexiblePosition() {
				return { rows: [{ asset: 'USDT', totalAmount: 6 }] };
			}
			async sapiGetSimpleEarnLockedPosition() {
				return { rows: [] };
			}
		};
	}
	t.mock.method(console, 'warn', () => undefined);
	t.mock.method(global, 'fetch', async () =>
		Response.json({ result: true, data: { totalInUsdt: 7 }, usdttwd: { buy: 30 } }),
	);
	return loads;
}

test('each snapshot loads markets once per exchange and keeps all account totals', async (t) => {
	const loads = fixture(t);
	const snapshot = await getPortfolioSnapshot();
	assert.equal(snapshot.total, 40);
	assert.equal(snapshot.exchanges.length, 10);
	assert.deepEqual(snapshot.failures, []);
	assert.deepEqual(loads, ['binance', 'bybit']);
	await Promise.all([getPortfolioSnapshot('binance'), getPortfolioSnapshot('binance')]);
	assert.deepEqual(loads, ['binance', 'bybit', 'binance', 'binance']);
});

test('failed market loading leaves later accounts free to retry', async (t) => {
	const loads = fixture(t, true);
	const snapshot = await getPortfolioSnapshot('binance');
	assert.deepEqual(snapshot.failures, ['binance spot']);
	assert.equal(snapshot.total, 15);
	assert.deepEqual(loads, ['binance', 'binance']);
});
