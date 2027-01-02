const assert = require('node:assert/strict');
const test = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');

const url = 'https://www.threads.com/@example/post/ABC';
const queryName = 'BarcelonaPostPageTargetQuery';

function bundle(docId) {
	return `name:"${queryName}",__relay_internal__pv__example}} __d("${queryName}_threadsRelayOperation",[],(function(a){b.exports="${docId}"`;
}

function mockThreads(t, count, loadBundle, staleId) {
	// Isolate the module's shared config between tests.
	delete require.cache[require.resolve('../services/sites/threads.ts')];
	const { fetchThreadsPost } = require('../services/sites/threads.ts');
	const urls = Array.from(
		{ length: count },
		(_, i) => `https://static.cdninstagram.com/rsrc.php/${i}.js`,
	);
	const downloads = [];
	const queries = [];
	t.mock.method(globalThis, 'fetch', async (target, { signal, body }) => {
		signal.throwIfAborted();
		if (target === url) {
			return new Response(`"LSD",[],{"token":"test"} ${JSON.stringify(urls)}`);
		}
		if (target.endsWith('/bulk-route-definitions/')) {
			const rootView = { props: { post_id: '42' } };
			return Response.json({
				payload: { payloads: { route: { result: { exports: { rootView } } } } },
			});
		}
		if (target.endsWith('/api/graphql')) {
			const fields = new URLSearchParams(body);
			const id = fields.get('doc_id');
			queries.push(id);
			assert.deepEqual(JSON.parse(fields.get('variables')), {
				postID: '42',
				sort_order: 'TOP',
				__relay_internal__pv__example: false,
			});
			if (id === staleId) return Response.json({ errors: [{ message: 'stale' }] });
			return Response.json({ data: { media: { caption: { text: 'ok' } } } });
		}
		const index = urls.indexOf(target);
		downloads.push(index);
		return loadBundle(index, signal);
	});
	return { post: () => fetchThreadsPost(url, '', 10000), downloads, queries };
}

test('Threads aborts pending downloads and skips queued bundles', { timeout: 5000 }, async (t) => {
	const late = Promise.withResolvers();
	const cancelled = [];
	const { post, downloads, queries } = mockThreads(t, 10, async (index, signal) => {
		if (index === 0) {
			await nextTurn();
			return new Response(bundle('123'));
		}
		signal.addEventListener('abort', () => cancelled.push(index), { once: true });
		if (index === 1) return { text: () => late.promise };
		return new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(signal.reason), { once: true });
		});
	});

	assert.equal((await post()).text, 'ok');
	assert.deepEqual(downloads, [0, 1, 2, 3, 4, 5, 6, 7]);
	assert.deepEqual(cancelled.sort(), [1, 2, 3, 4, 5, 6, 7]);
	late.reject(new Error('disconnected after cancellation'));
	await nextTurn();
	assert.deepEqual(queries, ['123']);
});

test('Threads keeps each bundle timeout independent of the batch', async (t) => {
	let timer;
	t.mock.method(AbortSignal, 'timeout', (ms) => {
		assert.equal(ms, 15000);
		timer = new AbortController();
		return timer.signal;
	});
	const { post, queries } = mockThreads(t, 2, (index, signal) => {
		if (index === 0) timer.abort();
		signal.throwIfAborted();
		return new Response(bundle(index ? '456' : '123'));
	});
	assert.equal((await post()).text, 'ok');
	assert.deepEqual(queries, ['456']);
});

test('Threads shares a scan and caches the first valid config', async (t) => {
	const { post, downloads, queries } = mockThreads(
		t,
		2,
		(index) => new Response(bundle(index ? '456' : '123')),
	);
	const posts = await Promise.all([post(), post()]);
	assert.deepEqual(
		posts.map((result) => result.text),
		['ok', 'ok'],
	);
	assert.equal((await post()).text, 'ok');
	assert.deepEqual(downloads, [0, 1]);
	assert.deepEqual(queries, ['123', '123', '123']);
});

test('Threads exhausts the queue on failure and allows a new scan after a disconnect', async (t) => {
	let recovered = false;
	const { post, downloads, queries } = mockThreads(t, 9, (index) => {
		if (index === 8) {
			return new Response(recovered ? bundle('123') : `name:"${queryName}"`);
		}
		throw new Error('disconnected');
	});
	await assert.rejects(post(), /Could not find BarcelonaPostPageTargetQuery .*\(9 scanned\)/);
	assert.deepEqual(downloads, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
	assert.deepEqual(queries, []);
	recovered = true;
	assert.equal((await post()).text, 'ok');
	assert.equal(downloads.length, 18);
});

test('Threads refreshes a stale config once and caches the replacement', async (t) => {
	let scans = 0;
	const { post, queries } = mockThreads(t, 1, () => new Response(bundle(++scans)), '1');
	assert.equal((await post()).text, 'ok');
	assert.equal((await post()).text, 'ok');
	assert.equal(scans, 2);
	assert.deepEqual(queries, ['1', '2', '2']);
});
