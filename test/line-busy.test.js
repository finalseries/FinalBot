const { test } = require('node:test');
const assert = require('node:assert/strict');

function stub(name, exports) {
	const filename = require.resolve(name);
	require.cache[filename] = { id: filename, filename, exports, loaded: true };
}

const { HTTPFetchError } = require('@line/bot-sdk');

function setup(adminApiEnabled) {
	const pushes = [];
	const lookups = [];
	const gate = Promise.withResolvers();
	const replies = [];
	const logs = [];
	let busy, webhook;
	const noop = () => undefined;
	const app = { get: noop, use: noop, listen: noop, post: (path, middleware, handle) => { webhook = handle; } };
	stub('express', Object.assign(() => app, { static: noop }));
	stub('@line/bot-sdk', { middleware: noop, HTTPFetchError, messagingApi: { MessagingApiClient: class {
		showLoadingAnimation() { return gate.promise; }
		async getProfile() { lookups.push('profile'); return { displayName: 'test' }; }
		async getGroupMemberCount() { lookups.push('members'); return { count: 1 }; }
		async getGroupSummary() { lookups.push('summary'); return {}; }
		async replyMessage(payload) {
			if (payload.replyToken.startsWith('error:')) {
				const body = payload.replyToken.slice(6);
				throw new HTTPFetchError('bad request', { status: 400, body });
			}
			replies.push(payload);
		}
		async pushMessage(payload) { pushes.push(payload); }
	} } });
	stub('../services/lifecycle.ts', { installProcessHandlers: noop, onShutdown: noop });
	stub('../services/sites/chain.ts', { setBusyProbe: (probe) => { busy = probe; } });
	stub('../services/publicMedia.ts', { startMediaCleanup: noop, publishFiles: async (files, limit) => files.slice(0, limit) });
	stub('../services/adminApi.ts', { adminApiEnabled, installConsoleCapture: noop, reportParse: (entry) => logs.push(entry), withLogSite: (_, fn) => fn() });
	stub('../services/media.ts', {
		extractMediaUrls: (text) => text.split(' '),
		findSupportedSite: () => ({ name: 'site' }),
		downloadMedia: async (url) => ({
			text: url, files: Array(5).fill({ type: 'image', urlPath: url, previewUrlPath: url + '-thumb' }), cleanup: noop, log: { info: noop },
		}),
	});
	Object.assign(process.env, { LINE_CHANNEL_SECRET: 'test', LINE_CHANNEL_ACCESS_TOKEN: 'test', LINE_PUBLIC_URL: 'https://example.com' });
	delete require.cache[require.resolve('../line.ts')];
	require('../line.ts');
	return { gate, replies, logs, busy, webhook, pushes, lookups };
}

function message(text) {
	return {
		type: 'message', message: { type: 'text', text }, source: { type: 'user', userId: 'u' }, replyToken: text,
	};
}

test('LINE reserves slots before loading and fits both links in a single five-message reply', async () => {
	const { gate, replies, logs, busy, webhook } = setup(true);
	const events = ['a b', 'c', 'd'].map(message);
	webhook({ body: { events } }, { sendStatus: () => undefined });
	assert.equal(busy(), true);
	assert.deepEqual(replies.map((entry) => entry.replyToken), ['d']);
	gate.resolve();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(busy(), false);
	const { messages } = replies.find((entry) => entry.replyToken === 'a b');
	assert.equal(messages[1].previewImageUrl, 'https://example.com/media/a-thumb');
	assert.deepEqual(messages.map((part) => part.text ?? part.originalContentUrl.split('/').at(-1)), [
		'a\n（共 5 个媒体，只附上 2 个）', 'a', 'a',
		'b\n（共 5 个媒体，只附上 1 个）', 'b',
	]);
	assert.deepEqual(Object.fromEntries(logs.map((entry) => [entry.url, entry.file_count ?? entry.result])), { a: 2, b: 1, c: 4, d: 'busy' });
});

test('only an invalid reply token triggers push, and admin-off skips all profile and group requests', async (t) => {
	const { gate, pushes, lookups, webhook } = setup(false);
	const errors = t.mock.method(console, 'error', () => undefined);
	gate.resolve();
	for (const event of [
		{ type: 'join', source: { type: 'group', groupId: 'g' } },
		message('error:{"message":"Invalid reply token"}'),
		message('error:{"message":"invalid message"}'),
		message('error:malformed'),
	]) {
		webhook({ body: { events: [event] } }, { sendStatus: () => undefined });
		await new Promise((resolve) => setImmediate(resolve));
	}
	assert.deepEqual(lookups, []);
	assert.equal(errors.mock.callCount(), 2);
	assert.deepEqual(pushes.map(({ to }) => to), ['u']);
});
