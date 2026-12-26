const { test } = require('node:test');
const assert = require('node:assert/strict');

function stub(name, exports) {
	const filename = require.resolve(name);
	require.cache[filename] = { id: filename, filename, exports, loaded: true };
}

test('LINE reserves slots before loading and fits both links in a single five-message reply', async () => {
	const gate = Promise.withResolvers();
	const replies = [];
	const logs = [];
	let busy, webhook;
	const noop = () => undefined;
	const app = { get: noop, use: noop, listen: noop, post: (path, middleware, handle) => { webhook = handle; } };
	stub('express', Object.assign(() => app, { static: noop }));
	stub('@line/bot-sdk', { middleware: noop, messagingApi: { MessagingApiClient: class {
		showLoadingAnimation() { return gate.promise; }
		async getProfile() { return { displayName: 'test' }; }
		async replyMessage(payload) { replies.push(payload); }
	} } });
	stub('../services/lifecycle.ts', { installProcessHandlers: noop, onShutdown: noop });
	stub('../services/sites/chain.ts', { setBusyProbe: (probe) => { busy = probe; } });
	stub('../services/publicMedia.ts', { startMediaCleanup: noop, publishFiles: async (files) => files });
	stub('../services/adminApi.ts', { installConsoleCapture: noop, reportParse: (entry) => logs.push(entry), withLogSite: (_, fn) => fn() });
	stub('../services/media.ts', {
		extractMediaUrls: (text) => text.split(' '),
		findSupportedSite: () => ({ name: 'site' }),
		downloadMedia: async (url) => ({
			text: url, files: Array(5).fill({ name: 'photo.jpg', urlPath: url }), cleanup: noop, log: { info: noop },
		}),
	});
	Object.assign(process.env, { LINE_CHANNEL_SECRET: 'test', LINE_CHANNEL_ACCESS_TOKEN: 'test', LINE_PUBLIC_URL: 'https://example.com' });
	require('../line.ts');
	const events = ['a b', 'c', 'd'].map((text) => ({
		type: 'message', message: { type: 'text', text }, source: { type: 'user', userId: 'u' }, replyToken: text,
	}));
	webhook({ body: { events } }, { sendStatus: noop });
	assert.equal(busy(), true);
	assert.deepEqual(replies.map((entry) => entry.replyToken), ['d']);
	gate.resolve();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(busy(), false);
	const { messages } = replies.find((entry) => entry.replyToken === 'a b');
	assert.deepEqual(messages.map((message) => message.text ?? message.originalContentUrl.split('/').at(-1)), ['a', 'a', 'a', 'b', 'b']);
	assert.deepEqual(Object.fromEntries(logs.map((entry) => [entry.url, entry.file_count ?? entry.result])), { a: 2, b: 1, c: 4, d: 'busy' });
});
