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
