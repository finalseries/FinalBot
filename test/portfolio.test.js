const { test } = require('node:test');
const assert = require('node:assert/strict');

// Substitute the exchange module before loading the portfolio service. No network or real keys.
process.env.PIONEX_API_KEY = 'test';
process.env.PIONEX_SECRET = 'test';
const modulePath = require.resolve('ccxt');
const exchanges = {};
require.cache[modulePath] = { id: modulePath, filename: modulePath, loaded: true, exports: exchanges };
const { getPortfolioSnapshot } = require('../services/portfolio.ts');

function fixture(t, { failFirstLoad = false, rate = () => 30 } = {}) {
	const loads = [];
	for (const name of ['binance', 'bybit']) {
		exchanges[name] = class {
			id = name;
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
		Response.json({ result: true, data: { totalInUsdt: 7 }, usdttwd: { buy: rate() } }),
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
	const loads = fixture(t, { failFirstLoad: true });
	const snapshot = await getPortfolioSnapshot('binance');
	assert.deepEqual(snapshot.failures, ['binance spot']);
	assert.equal(snapshot.total, 15);
	assert.deepEqual(loads, ['binance', 'binance']);
});

test('locked positions reuse prices across pages and keep each amount and category in order', async (t) => {
	fixture(t);
	const calls = [];
	const rows = Array.from({ length: 120 }, (_, i) => ({ asset: 'X' + (i % 3), totalAmount: i + 1 }));
	exchanges.binance = class extends exchanges.binance {
		async sapiGetSimpleEarnLockedPosition({ current, size }) {
			return { rows: rows.slice((current - 1) * size, current * size), total: rows.length };
		}
		async fetchTicker(symbol) {
			calls.push(symbol);
			return { last: 10 };
		}
	};
	const snapshot = await getPortfolioSnapshot('binance');
	assert.deepEqual(snapshot.failures, []);
	assert.equal(snapshot.earnTotal, 72606);
	assert.deepEqual(snapshot.exchanges.find((account) => account.type === 'earn').holdings, [
		{ asset: 'USDT', amount: 6, value: 6, category: 'flexible' },
		...rows.map(({ asset, totalAmount: amount }) => ({ asset, amount, value: amount * 10, category: 'locked' })),
	]);
	assert.deepEqual(calls, ['X0/USDT', 'X1/USDT', 'X2/USDT']);
});

test('a fallback price never masks a retry of a failed or invalid higher-priority symbol', async (t) => {
	fixture(t);
	const calls = [];
	const prices = [0, -1, Infinity, NaN, 9];
	exchanges.binance = class extends exchanges.binance {
		async sapiGetSimpleEarnLockedPosition() {
			return { rows: Array.from({ length: 7 }, () => ({ asset: 'X', totalAmount: 1 })) };
		}
		async fetchTicker(symbol) {
			calls.push(symbol);
			if (calls.length === 1) throw new Error('connection reset');
			if (symbol === 'X/USD') return { bid: '7' };
			return { close: prices.shift() };
		}
	};
	const snapshot = await getPortfolioSnapshot('binance');
	const earn = snapshot.exchanges.find((account) => account.type === 'earn');
	assert.deepEqual(earn.holdings.map((row) => row.value), [6, 7, 7, 7, 7, 7, 9, 9]);
	assert.deepEqual(calls, ['X/USDT', 'X/USD', ...Array(5).fill('X/USDT')]);
});

test('accounts share prices within a client while exchanges keep their own prices and symbol priorities', async (t) => {
	fixture(t);
	const calls = [];
	for (const name of ['binance', 'bybit']) {
		exchanges[name] = class extends exchanges[name] {
			async fetchBalance() {
				return { total: { BTC: 2, EQ_MSTR: 1, ZERO: 0, NEG: -1 } };
			}
			async fetchTicker(symbol) {
				calls.push([name, symbol]);
				return { ask: name === 'binance' ? 10 : 20 };
			}
			async privateGetV5EarnPosition() {
				return { result: { list: [{ coin: 'BTC', amount: 3 }] } };
			}
		};
	}
	const snapshot = await getPortfolioSnapshot();
	assert.deepEqual(snapshot.failures, []);
	assert.equal(snapshot.spotTotal, 90);
	assert.equal(snapshot.fundingTotal, 90);
	assert.equal(snapshot.inverseContractWalletTotal, 30);
	assert.equal(snapshot.earnTotal, 126);
	assert.deepEqual(calls, [
		['binance', 'BTC/USDT'],
		['binance', 'MSTRB/USDT'],
		['bybit', 'BTC/USDT'],
		['bybit', 'EQ_MSTR/USDT'],
	]);
});

test('concurrent and later snapshots fetch independent quotes and refresh the TWD rate', async (t) => {
	let rate = 30;
	fixture(t, { rate: () => rate });
	const quotes = [10, 20, 40];
	const calls = [];
	exchanges.binance = class extends exchanges.binance {
		price = quotes.shift();
		async fetchBalance() {
			return { total: { BTC: 1 } };
		}
		async fetchTicker() {
			calls.push(this.price);
			return { last: this.price };
		}
	};
	const snapshots = await Promise.all([getPortfolioSnapshot('binance'), getPortfolioSnapshot('binance')]);
	rate = 32;
	snapshots.push(await getPortfolioSnapshot('binance'));
	assert.deepEqual(snapshots.map((snapshot) => snapshot.total), [40, 70, 130]);
	assert.deepEqual(snapshots.map((snapshot) => snapshot.totalTwd), [1200, 2100, 4160]);
	assert.deepEqual(calls, [10, 20, 40]);
});
