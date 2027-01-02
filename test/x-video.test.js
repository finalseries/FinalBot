const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { fetchXPost } = require('../services/sites/x.ts');

function mp4(bitrate) {
	return { url: `https://video.twimg.com/${bitrate}.mp4`, bitrate, content_type: 'video/mp4' };
}

const low = mp4(1000);
const mid = mp4(2000);
const high = mp4(3000);
const hls = { url: 'https://video.twimg.com/list.m3u8', content_type: 'application/x-mpegURL' };
const variants = [low, hls, high, mid];
const size = (bytes) => new Response(null, { headers: { 'content-length': String(bytes) } });

function fixture(t, formats, head, download = () => new Response('video')) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-video-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const calls = [];
	const photo = 'https://pbs.twimg.com/cover.jpg';
	t.mock.method(globalThis, 'fetch', async (url, { method = 'GET' }) => {
		if (url.startsWith('https://cdn.syndication.twimg.com/')) {
			return Response.json({
				__typename: 'Tweet',
				mediaDetails: [
					{ type: 'video', video_info: { variants: formats } },
					{ type: 'photo', media_url_https: photo },
				],
			});
		}
		if (url === `${photo}?name=orig`) return new Response('photo');
		calls.push(`${method} ${url}`);
		return method === 'HEAD' ? head(url) : download();
	});
	return { calls, run: () => fetchXPost('https://x.com/test/status/42', dir, 100) };
}

test('X picks the highest bitrate MP4 when it fits exactly', async (t) => {
	const { calls, run } = fixture(t, variants, () => size(100));
	await run();
	assert.deepEqual(calls, [`HEAD ${high.url}`, `GET ${high.url}`]);
});

test('X keeps checking for a fit after a missing Content-Length', async (t) => {
	const { calls, run } = fixture(t, variants, (url) =>
		url === high.url ? new Response(null) : size(50),
	);
	await run();
	assert.deepEqual(calls, [`HEAD ${high.url}`, `HEAD ${mid.url}`, `GET ${mid.url}`]);
});

test('X skips the last HEAD after an oversized variant and a slow disconnect', async (t) => {
	const { calls, run } = fixture(t, variants, async (url) => {
		if (url === high.url) return size(101);
		await delay(10);
		throw new Error('disconnected');
	});
	const post = await run();
	assert.equal(post.files.length, 2);
	assert.deepEqual(calls, [`HEAD ${high.url}`, `HEAD ${mid.url}`, `GET ${low.url}`]);
});

test('X downloads the only MP4 without probing it', async (t) => {
	const { calls, run } = fixture(t, [low, hls], () => size(50));
	await run();
	assert.deepEqual(calls, [`GET ${low.url}`]);
});

test('X keeps the photo when there is no MP4', async (t) => {
	const { calls, run } = fixture(t, [hls]);
	const post = await run();
	assert.deepEqual(calls, []);
	assert.deepEqual(
		post.files.map((file) => file.name),
		['image-2.jpg'],
	);
});

test('X still rejects an off-CDN fallback before requesting it', async (t) => {
	const { calls, run } = fixture(t, [{ ...low, url: 'https://example.org/video.mp4' }]);
	await assert.rejects(run(), /Refusing to download/);
	assert.deepEqual(calls, []);
});

test('X still checks the download limit on the last MP4', async (t) => {
	const { run } = fixture(
		t,
		[low],
		() => size(50),
		() => size(500_000_001),
	);
	await assert.rejects(run(), /too large to download/);
});

test('X propagates a failed GET for the fallback MP4', async (t) => {
	const { run } = fixture(
		t,
		[low],
		() => size(50),
		() => new Response(null, { status: 503 }),
	);
	await assert.rejects(run(), /Media request returned HTTP 503/);
});
