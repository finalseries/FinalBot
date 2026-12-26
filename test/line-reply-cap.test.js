const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate } = require('node:timers/promises');

const origin = 'https://example.invalid';
const album = `${origin}/album`;
const clip = `${origin}/clip`;
const video = `${origin}/media/clip.mp4`;
const images = Array.from({ length: 4 }, (_, i) => `${origin}/media/${i}.jpg`);
const noop = () => undefined;

// Each test file runs in its own process. Load the real webhook with no server or network.
function stub(name, exports) {
	const id = require.resolve(name);
	require.cache[id] = { id, filename: id, loaded: true, exports };
}

async function runEvent(count, { offline, replyFails } = {}) {
	const downloads = [];
	const published = [];
	const cleaned = [];
	const replies = [];
	const logs = [];
	let webhook;
	let drain;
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
	stub('@line/bot-sdk', {
		middleware: noop,
		HTTPFetchError: class extends Error {},
		messagingApi: {
			MessagingApiClient: class {
				async replyMessage({ messages }) {
					replies.push(messages.map((m) => m.text ?? m.originalContentUrl));
					if (replyFails) throw new Error('send failed');
				}
			},
		},
	});
	stub('../services/env.ts', {});
	stub('../services/lifecycle.ts', {
		installProcessHandlers: noop,
		onShutdown(phase, fn) {
			if (phase === 'drain') drain = fn;
		},
		waitUntil: (idle) => idle(),
	});
	stub('../services/sites/chain.ts', { setBusyProbe: noop });
	stub('../services/adminApi.ts', {
		adminApiEnabled: true,
		installConsoleCapture: noop,
		withLogSite: (site, fn) => fn(),
		reportParse: ({ url, result, file_count, error_message }) =>
			logs.push([url, result, file_count, error_message]),
	});
	stub('../services/media.ts', {
		extractMediaUrls: (text) => text.split(' '),
		findSupportedSite: () => ({ name: 'fixture' }),
		async downloadMedia(url) {
			downloads.push(url);
			if (offline === url) throw new Error('offline');
			const files =
				url === album
					? Array.from({ length: count }, (_, i) => ({ name: `${i}.jpg` }))
					: [{ name: 'clip.mp4' }];
			return {
				text: url === album ? 'album' : 'clip',
				files,
				log: { info: noop },
				cleanup: () => cleaned.push(url),
			};
		},
	});
	stub('../services/publicMedia.ts', {
		startMediaCleanup: noop,
		async publishFiles(files) {
			published.push(files.length);
			return files.map(({ name }) => ({
				name,
				urlPath: name,
				previewUrlPath: name.endsWith('.mp4') ? 'preview.jpg' : null,
			}));
		},
	});
	process.env.LINE_CHANNEL_SECRET = 'test';
	process.env.LINE_CHANNEL_ACCESS_TOKEN = 'test';
	process.env.LINE_PUBLIC_URL = origin;
	delete require.cache[require.resolve('../line.ts')];
	require('../line.ts');
	const event = {
		type: 'message',
		source: { type: 'room', roomId: 'room' },
		message: { type: 'text', text: `${album} ${clip}` },
		replyToken: 'test',
	};
	webhook({ body: { events: [event] } }, { sendStatus: (status) => assert.equal(status, 200) });
	// The webhook acknowledges before processing. All stubbed operations resolve in microtasks.
	await setImmediate();
	assert.equal(drain(), true);
	return { downloads, published, cleaned, replies, logs };
}

for (const count of [2, 3, 4, 10]) {
	test(`LINE reply after ${count} images only processes links that fit`, async () => {
		const hasRoom = count < 4;
		const urls = hasRoom ? [album, clip] : [album];
		const result = await runEvent(count);
		assert.deepEqual(result.downloads, urls);
		assert.deepEqual(result.published, hasRoom ? [count, 1] : [count]);
		assert.deepEqual(result.cleaned, urls);
		const messages = ['album', ...images.slice(0, count)];
		if (hasRoom) messages.push('clip');
		if (count === 2) messages.push(video);
		assert.deepEqual(result.replies, [messages]);
		const logs = [[album, 'success', count, undefined]];
		if (hasRoom) logs.push([clip, 'success', 1, undefined]);
		assert.deepEqual(result.logs, logs);
	});
}

test('LINE keeps the second link after a failed first download', async () => {
	const result = await runEvent(4, { offline: album });
	assert.deepEqual(result.replies, [['❌ 解析失败了 😢', 'clip', video]]);
	assert.deepEqual(result.cleaned, [clip]);
	assert.deepEqual(result.logs, [
		[album, 'failed', undefined, 'offline'],
		[clip, 'success', 1, undefined],
	]);
});

test('LINE reports a disconnected second link in the last reply slot', async () => {
	const result = await runEvent(3, { offline: clip });
	assert.deepEqual(result.replies, [['album', ...images.slice(0, 3), '❌ 解析失败了 😢']]);
	assert.deepEqual(result.logs, [
		[album, 'success', 3, undefined],
		[clip, 'failed', undefined, 'offline'],
	]);
});

test('LINE cleans up after a failed reply and only logs the attempted link', async () => {
	const result = await runEvent(4, { replyFails: true });
	assert.deepEqual(result.downloads, [album]);
	assert.deepEqual(result.cleaned, [album]);
	assert.deepEqual(result.replies, [['album', ...images]]);
	assert.deepEqual(result.logs, [[album, 'failed', 4, '回复失败: send failed']]);
});
