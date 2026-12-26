const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: nextTurn } = require('node:timers/promises');

// Each test file runs in its own process. Load the real webhook with in-memory dependencies.
Object.assign(process.env, {
	LINE_CHANNEL_SECRET: 'fake',
	LINE_CHANNEL_ACCESS_TOKEN: 'fake',
	LINE_PUBLIC_URL: 'https://example.invalid',
});

function stub(name, exports) {
	const id = require.resolve(name);
	require.cache[id] = { id, filename: id, loaded: true, exports };
}

function setup(t, showLoadingAnimation) {
	const noop = () => undefined;
	const replies = [];
	const records = [];
	const downloads = [];
	const hooks = {};
	let webhook;
	let busy;
	const app = {
		get: noop,
		use: noop,
		listen: noop,
		post(path, middleware, handler) {
			if (path === '/webhook') webhook = handler;
		},
	};
	const express = () => app;
	express.static = noop;
	stub('express', express);
	class MessagingApiClient {
		showLoadingAnimation = showLoadingAnimation;
		getProfile = async () => ({ displayName: 'Test' });
		getGroupMemberProfile = this.getProfile;
		replyMessage = async (reply) => replies.push(reply);
	}
	stub('@line/bot-sdk', { middleware: noop, messagingApi: { MessagingApiClient } });
	stub('../services/env.ts', {});
	stub('../services/sites/chain.ts', { setBusyProbe: (probe) => (busy = probe) });
	stub('../services/lifecycle.ts', {
		installProcessHandlers: noop,
		onShutdown: (phase, hook) => (hooks[phase] = hook),
		waitUntil: (done) => done(),
	});
	stub('../services/adminApi.ts', {
		installConsoleCapture: noop,
		adminApiEnabled: true,
		reportActivity: noop,
		reportParse: (record) => records.push(record),
		withLogSite: (site, fn) => fn(),
	});
	stub('../services/publicMedia.ts', { startMediaCleanup: noop, publishFiles: async () => [] });
	stub('../services/media.ts', {
		extractMediaUrls: (text) => [text],
		findSupportedSite: () => ({ name: 'test' }),
		downloadMedia: async (url) => {
			downloads.push(url);
			return { text: 'sample', files: [], log: { info: noop }, cleanup: noop };
		},
	});
	t.mock.method(console, 'log', noop);
	delete require.cache[require.resolve('../line.ts')];
	require('../line.ts');
	function send(...events) {
		webhook({ body: { events } }, { sendStatus: (status) => assert.equal(status, 200) });
	}
	return { send, replies, records, downloads, busy, drained: hooks.drain };
}

function message(id, type = 'user') {
	return {
		type: 'message',
		source: { type, userId: id, groupId: type === 'group' ? 'group-id' : undefined },
		message: { type: 'text', text: `https://example.invalid/${id}` },
		replyToken: id,
	};
}

test('slow LINE animations occupy both slots before other events can start', async (t) => {
	const animation = Promise.withResolvers();
	const loading = t.mock.fn(() => animation.promise);
	const { send, replies, records, downloads, busy, drained } = setup(t, loading);
	const events = Array.from({ length: 40 }, (_, i) => message(String(i)));
	send(...events);
	assert.equal(loading.mock.callCount(), 2);
	assert.equal(busy(), true);
	assert.equal(drained(), false);
	await nextTurn();
	assert.equal(downloads.length, 0);
	assert.deepEqual(
		replies.map((r) => r.replyToken),
		events.slice(2).map((e) => e.replyToken),
	);
	for (const reply of replies) {
		assert.match(reply.messages[0].text, /处理中的链接太多，请稍后再试/);
	}
	assert.equal(records.length, 38);
	for (const entry of records) assert.equal(entry.result, 'busy');

	animation.resolve();
	await nextTurn();
	assert.deepEqual(
		downloads,
		events.slice(0, 2).map((e) => e.message.text),
	);
	assert.equal(replies.length, 40);
	assert.equal(records.filter((r) => r.result === 'success').length, 2);
	assert.equal(busy(), false);
	assert.equal(drained(), true);

	send(message('group', 'group'));
	await nextTurn();
	assert.equal(loading.mock.callCount(), 2);
	assert.equal(replies.at(-1).messages[0].text, 'sample');
	assert.equal(records.at(-1).group_external_id, 'group-id');
});

test('LINE animation errors still allow downloads and release both slots', async (t) => {
	const warn = t.mock.method(console, 'warn', () => undefined);
	const { send, replies, records, drained } = setup(t, ({ chatId }) => {
		if (chatId === 'sync') throw new Error('offline');
		if (chatId === 'async') return Promise.reject(new Error('offline'));
		return Promise.resolve();
	});
	send(message('sync'), message('async'));
	await nextTurn();
	assert.equal(warn.mock.callCount(), 2);
	assert.equal(drained(), true);
	send(message('retry1'), message('retry2'));
	await nextTurn();
	assert.equal(replies.length, 4);
	assert.deepEqual(
		records.map((r) => r.result),
		Array(4).fill('success'),
	);
	assert.equal(drained(), true);
});
