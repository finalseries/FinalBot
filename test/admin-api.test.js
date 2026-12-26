const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.ADMIN_API_URL = 'https://admin.test';
process.env.ADMIN_API_TOKEN = 'test';
const admin = require('../services/adminApi.ts');

test('only complete portfolio snapshots replace the last balance in admin', async (t) => {
	const warn = t.mock.method(console, 'warn', () => undefined);
	const send = t.mock.method(global, 'fetch', async () => Response.json({ success: true }));
	const exchanges = [{ exchange: 'bybit', type: 'spot', total: 100 }];
	await admin.reportPortfolio({ exchanges, failures: ['bybit earn'] });
	await admin.reportPortfolio({ exchanges: [], failures: [] });
	assert.equal(send.mock.callCount(), 0);
	assert.match(warn.mock.calls[0].arguments.join(' '), /bybit earn/);
	assert.match(warn.mock.calls[1].arguments.join(' '), /no accounts/);
	await admin.reportPortfolio({ exchanges, total: 100, failures: [] });
	assert.equal(send.mock.callCount(), 1);
	const payload = JSON.parse(send.mock.calls[0].arguments[1].body);
	assert.equal(payload.total_usdt, 100);
	assert.deepEqual(payload.accounts, exchanges);
	assert.deepEqual(payload.failures, []);
});

test('logs arriving during a failed flush do not bypass backoff or the queue cap', async (t) => {
	const timers = [];
	t.mock.method(global, 'setTimeout', (fn, delay) => {
		timers.push({ fn, delay });
		return { unref: () => undefined };
	});
	const first = Promise.withResolvers();
	const sent = [];
	t.mock.method(global, 'fetch', async (_, { body }) => {
		const { logs } = JSON.parse(body);
		if (sent.length === 0) {
			sent.push(logs.length);
			return first.promise;
		}
		sent.push(...logs.map((row) => Number(row.url)));
		return Response.json({ success: true });
	});
	const log = (id) => admin.reportParse({ url: String(id) });
	for (let i = 0; i < 500; i++) log(i);
	assert.deepEqual(timers.map((timer) => timer.delay), [3000]);
	const running = timers.shift().fn();
	for (let i = 500; i < 5200; i++) log(i);
	first.resolve(Response.json({}, { status: 503 }));
	await running;
	assert.deepEqual(timers.map((timer) => timer.delay), [30000]);
	await timers.shift().fn();
	assert.equal(sent.shift(), 500);
	assert.deepEqual(sent, Array.from({ length: 5000 }, (_, i) => i + 200));
	assert.equal(timers.length, 0);
});

test('movie, Dota and AI requests keep distinct paths, methods and error descriptions', async (t) => {
	const requests = [];
	t.mock.method(global, 'fetch', async (url, options) => {
		requests.push([new URL(url).pathname, options.method, options.body]);
		return Response.json({ success: true, data: { status: 200 } });
	});
	await admin.movieRequest('GET', '/list');
	await admin.dotaRequest('POST', '/sent', {});
	assert.deepEqual(await admin.aiGatewayRequest('/messages', {}, 5000), { status: 200 });
	assert.deepEqual(requests, [
		['/api/v1/bot/internal/movies/list', 'GET', undefined],
		['/api/v1/bot/internal/dota/sent', 'POST', '{}'],
		['/api/v1/ai_usage/internal/ai/messages', 'POST', '{}'],
	]);
	t.mock.method(global, 'fetch', async () => Response.json({ msg: 'down' }, { status: 503 }));
	await assert.rejects(admin.aiGatewayRequest('/messages', {}, 5000), /AI gateway request failed .*503: down/);
	await assert.rejects(admin.movieRequest('GET', '/list'), /Movie storage request failed .*503: down/);
	t.mock.method(global, 'fetch', async () => Response.json({ detail: 'unconfigured' }, { status: 503 }));
	await assert.rejects(admin.aiGatewayRequest('/messages', {}, 5000), /503: unconfigured/);
});
