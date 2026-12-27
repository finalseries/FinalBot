const { test } = require('node:test');
const assert = require('node:assert/strict');

// Substitute the exchange module before loading the portfolio service. No network or real keys.
for (const prefix of ['PIONEX', 'BYBIT', 'BINANCE']) {
	process.env[prefix + '_API_KEY'] = 'test';
	process.env[prefix + '_SECRET'] = 'test';
}
const modulePath = require.resolve('ccxt');
const exchanges = {};
require.cache[modulePath] = { id: modulePath, filename: modulePath, loaded: true, exports: exchanges };
const { getPortfolioSnapshot, createPortfolioEmbed } = require('../services/portfolio.ts');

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

test('a shared quote keeps the Bybit subtotal and failures when other accounts are offline', async (t) => {
	fixture(t);
	const calls = [];
	exchanges.bybit = class extends exchanges.bybit {
		async fetchBalance() {
			return { total: { BTC: 1 } };
		}
		async fetchPositions() {
			throw new Error('offline');
		}
		async privateGetV5EarnPosition({ category }) {
			if (category === 'FlexibleSaving') throw new Error('offline');
			return { result: { list: [{ coin: 'BTC', amount: 3 }] } };
		}
		async fetchTicker(symbol) {
			calls.push(symbol);
			return { last: 10 };
		}
	};
	const snapshot = await getPortfolioSnapshot('bybit');
	assert.deepEqual(calls, ['BTC/USDT']);
	assert.deepEqual(snapshot.failures, ['bybit futures', 'bybit earn (FlexibleSaving)']);
	assert.equal(snapshot.earnTotal, 30);
	assert.equal(snapshot.total, 50);
	assert.match(createPortfolioEmbed(snapshot).toJSON().fields.at(-1).name, /小计/);
});

test('unavailable accounts are excluded and a partial snapshot is labeled', async (t) => {
	fixture(t);
	exchanges.bybit.prototype.fetchPositions = async () => { throw new Error('offline'); };
	exchanges.bybit.prototype.privateGetV5EarnPosition = async ({ category }) => {
		if (category === 'OnChain') throw new Error('offline');
		return { result: { list: [{ coin: 'USDT', amount: 5 }] } };
	};
	const partial = await getPortfolioSnapshot('bybit');
	assert.deepEqual(partial.failures, ['bybit futures', 'bybit earn (OnChain)']);
	assert.equal(partial.total, 8);
	assert.equal(partial.exchanges.some((entry) => entry.type === 'futures'), false);
	const fields = createPortfolioEmbed(partial).toJSON().fields;
	assert.match(fields.at(-1).name, /小计/);
	assert.ok(fields.some((field) => field.value.includes('OnChain')));
	exchanges.bybit.prototype.privateGetV5EarnPosition = async () => { throw new Error('offline'); };
	const snapshot = await getPortfolioSnapshot('bybit');
	assert.deepEqual(snapshot.failures, ['bybit futures', 'bybit earn']);
	assert.deepEqual(snapshot.exchanges.map((entry) => entry.type), ['spot', 'funding']);
});

test('all skips exchanges without a full key pair', async (t) => {
	const loads = fixture(t);
	delete process.env.BYBIT_SECRET;
	t.after(() => { process.env.BYBIT_SECRET = 'test'; });
	const snapshot = await getPortfolioSnapshot();
	assert.deepEqual(loads, ['binance']);
	assert.deepEqual(snapshot.failures, []);
});

test('optional MSTR values distinguish missing data from real zeroes', async (t) => {
	const { fetchMstrMnav, formatMstrMnav } = require('../services/mstr.ts');
	let value = null;
	t.mock.method(global, 'fetch', async (url) => Response.json(url.endsWith('mstrKpiData')
		? [{ price: 200, priceVarPerc: value }]
		: { results: { netBtcPerShareUsd: 100, btcHoldings: value, mNav: value } }));
	for (value of [null, '', '  ']) {
		assert.doesNotMatch(formatMstrMnav(await fetchMstrMnav()), /%|持有|官方 EV/);
	}
	value = 0;
	assert.match(formatMstrMnav(await fetchMstrMnav()), /0[.]00%.*官方 EV 0[.]00x.*持有 0 BTC/s);
});

test('futures keep direct notional, inverse and linear pricing and skip invalid positions', async (t) => {
	fixture(t);
	exchanges.binance.prototype.fetchPositions = async () => [
		{ contracts: 1, markPrice: 2, notional: 10 },
		{ contracts: -3, markPrice: 2, symbol: 'BTC/USDT' },
		{ contracts: 2, markPrice: 4, contractSize: 100, symbol: 'BTC/USD' },
		{ contracts: 1, markPrice: 0, notional: 1000 },
		{ contracts: 0, markPrice: 1, notional: 1000 },
	];
	const data = await getPortfolioSnapshot('binance');
	assert.deepEqual(data.failures, []);
	assert.deepEqual(data.exchanges.find((entry) => entry.type === 'futures').holdings.map((item) => item.value), [10, 6, 50]);
	assert.equal(data.futuresTotal, 66);
});
