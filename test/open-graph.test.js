const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { fetchFacebookPreview } = require('../services/sites/facebook.ts');

const POST = 'https://www.facebook.com/example/posts/1';
const IMAGE = 'https://example.fbcdn.net/cover';
const LIMIT_ERROR = { message: 'Image exceeds the upload limit' };
let dir;

beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), 'open-graph-'));
});
afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

function mockPreview(t, image, imageUrl = IMAGE) {
	return t.mock.method(global, 'fetch', async (url, options) => {
		assert.ok(options.signal instanceof AbortSignal);
		if (url === POST) {
			return new Response(
				'<meta property="og:title" content="Example">' +
					`<meta property="og:image" content="${imageUrl}">`,
			);
		}
		assert.equal(url, IMAGE);
		return image;
	});
}

// Disable prefetch so every pull corresponds to an explicit read.
function streamImage(t, chunks, headers) {
	const state = { pulls: 0, cancelled: false };
	const body = new ReadableStream(
		{
			pull(controller) {
				const chunk = chunks[state.pulls++];
				if (chunk === undefined) controller.close();
				else if (chunk instanceof Error) controller.error(chunk);
				else controller.enqueue(Buffer.from(chunk));
			},
			cancel() {
				state.cancelled = true;
			},
		},
		{ highWaterMark: 0 },
	);
	mockPreview(t, new Response(body, { headers: { 'content-type': 'image/jpeg', ...headers } }));
	return state;
}

test('an untrusted CDN gets a text preview without an image request', async (t) => {
	const fetch = mockPreview(t, null, 'https://example.fbcdn.net.invalid/cover');
	const result = await fetchFacebookPreview(POST, dir, 4);
	assert.equal(fetch.mock.callCount(), 1);
	assert.deepEqual(result.files, []);
	assert.equal(result.author, 'Example');
});

test('a JPEG exactly at the limit preserves the bytes and preview metadata', async (t) => {
	const state = streamImage(t, ['ab', 'cd'], {
		'content-type': 'image/jpeg; charset=binary',
		'content-length': '4',
	});
	const stages = [];
	const result = await fetchFacebookPreview(POST, dir, 4, (stage) => stages.push(stage));
	const file = path.join(dir, 'image.jpg');
	assert.deepEqual(result.files, [{ name: 'image.jpg', path: file }]);
	assert.equal(await fs.readFile(file, 'utf8'), 'abcd');
	assert.equal(result.author, 'Example');
	assert.equal(result.compressed, false);
	assert.deepEqual(stages, ['downloading']);
	assert.equal(state.cancelled, false);
});

for (const headers of [{}, { 'content-encoding': 'Identity' }]) {
	test(`oversized length cancels before reading (${headers['content-encoding'] ?? 'plain'})`, async (t) => {
		const state = streamImage(t, ['abcde'], { 'content-length': '5', ...headers });
		await assert.rejects(fetchFacebookPreview(POST, dir, 4), LIMIT_ERROR);
		assert.deepEqual(state, { pulls: 0, cancelled: true });
		assert.deepEqual(await fs.readdir(dir), []);
	});
}

for (const headers of [
	{},
	{ 'content-length': '2' },
	{ 'content-encoding': 'br', 'content-length': '3' },
]) {
	test(`one byte over stops the decoded stream ${JSON.stringify(headers)}`, async (t) => {
		const state = streamImage(t, ['abcd', 'e', 'unread'], headers);
		await assert.rejects(fetchFacebookPreview(POST, dir, 4), LIMIT_ERROR);
		assert.deepEqual(state, { pulls: 2, cancelled: true });
		assert.deepEqual(await fs.readdir(dir), []);
	});
}

for (const length of ['5e2', '5.5', '5, 5', '9007199254740992']) {
	test(`unreliable length "${length}" defers to the actual body`, async (t) => {
		streamImage(t, ['ok'], { 'content-length': length });
		const { files } = await fetchFacebookPreview(POST, dir, 4);
		assert.equal(await fs.readFile(files[0].path, 'utf8'), 'ok');
	});
}

test('chunked transfer ignores a conflicting Content-Length', async (t) => {
	streamImage(t, ['ok'], { 'transfer-encoding': 'chunked', 'content-length': '5' });
	const { files } = await fetchFacebookPreview(POST, dir, 4);
	assert.equal(await fs.readFile(files[0].path, 'utf8'), 'ok');
});

test('gzip length can exceed the limit when the decoded GIF fits', async (t) => {
	// One black pixel, with a two-entry global color table.
	const gif = Buffer.from(
		'47494638396101000100800000000000ffffff2c00000000010001000002024401003b',
		'hex',
	);
	const encoded = gzipSync(gif);
	assert.ok(encoded.length > gif.length);
	const decoded = new Response(encoded).body.pipeThrough(new DecompressionStream('gzip'));
	const headers = {
		'content-type': 'image/gif',
		'content-encoding': 'gzip',
		'content-length': String(encoded.length),
	};
	mockPreview(t, new Response(decoded, { headers }));
	const { files } = await fetchFacebookPreview(POST, dir, gif.length);
	assert.equal(files[0].name, 'image.gif');
	assert.deepEqual(await fs.readFile(files[0].path), gif);
});

for (const body of [null, '']) {
	test(`a ${body === null ? 'missing' : 'zero-byte'} body is an empty file`, async (t) => {
		mockPreview(t, new Response(body, { headers: { 'content-type': 'image/png' } }));
		await assert.rejects(fetchFacebookPreview(POST, dir, 4), {
			code: 'EMPTY_FILE',
			detail: 'image.png is 0 bytes',
		});
		assert.deepEqual(await fs.readdir(dir), []);
	});
}

test('a disconnected stream preserves its error and leaves no partial file', async (t) => {
	const error = new Error('disconnected');
	streamImage(t, ['ab', error]);
	await assert.rejects(fetchFacebookPreview(POST, dir, 4), (err) => err === error);
	assert.deepEqual(await fs.readdir(dir), []);
});

test('failure to create the output cancels the stream and preserves existing files', async (t) => {
	const file = path.join(dir, 'image.jpg');
	await fs.writeFile(file, 'existing');
	const state = streamImage(t, ['ab']);
	await assert.rejects(fetchFacebookPreview(POST, dir, 4), { code: 'EEXIST' });
	assert.deepEqual(state, { pulls: 0, cancelled: true });
	assert.equal(await fs.readFile(file, 'utf8'), 'existing');
});

for (const [status, type] of [
	[503, 'image/png'],
	[200, 'text/html'],
]) {
	test(`HTTP ${status} (${type}) takes precedence over the size check`, async (t) => {
		const headers = { 'content-type': type, 'content-length': '5' };
		mockPreview(t, new Response('error', { status, headers }));
		await assert.rejects(fetchFacebookPreview(POST, dir, 4), {
			message: `Image request returned HTTP ${status} (${type})`,
		});
		assert.deepEqual(await fs.readdir(dir), []);
	});
}
