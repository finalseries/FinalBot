// Run from either revision's repo root with Node. Append "legacy" after count and delay
// to simulate vectors without a check date. Only the admin transport is simulated.
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const load = createRequire(resolve('index.ts'));

const prefix = (process.env.MOVIE_EMBEDDING_MODEL || 'voyage-3.5') + ':512:';
const movie = (id, type = 'movie') => ({ id, type, title: 'Test ' + id, rating: 8 });
const history = (count) => Array.from({ length: count }, (_, i) => movie(i + 1));
const vector = (value) => Array.from({ length: 512 }, (_, i) => (i ? value : 1));

function fixture(ms = 0) {
	const saved = new Map();
	const reads = [];
	const writes = [];
	const details = [];
	const charges = [];
	const source = (id) => ({ id, title: 'Test ' + id, name: 'Test ' + id, overview: 'sample' });
	const mock = {
		read: (keys) =>
			Object.fromEntries(
				keys.filter((key) => saved.has(key)).map((key) => [key, saved.get(key)]),
			),
		details: source,
		embed: () => vector(1),
	};
	async function movieRequest(method, path, body) {
		if (ms) await delay(ms);
		if (method === 'POST' && path === '/cache/embeddings/read') {
			reads.push(body.keys);
			return mock.read(body.keys);
		}
		if (method === 'PUT' && path === '/cache/embeddings') {
			writes.push(body.items);
			for (const [key, entry] of Object.entries(body.items)) saved.set(key, entry);
			return;
		}
		if (method === 'POST' && path === '/sources/tmdb') {
			details.push(body.path);
			const id = Number(body.path.split('/').pop());
			return { status: 200, body: await mock.details(id) };
		}
		throw new Error('Unexpected request ' + path);
	}
	async function aiGatewayRequest(path, { caller, body }, timeoutMs) {
		charges.push({ path, caller, body, timeoutMs });
		if (mock.status) return { status: mock.status, body: {} };
		const data = await Promise.all(
			body.input.map(async (text, index) => ({ index, embedding: await mock.embed(text) })),
		);
		return { status: 200, body: { data } };
	}

	// Each fixture starts with an empty process cache, including the modules that capture admin.
	for (const name of [
		'aiUsage',
		'movies/store',
		'movies/tmdb',
		'movies/embeddings',
		'movies/similar',
	]) {
		delete require.cache[load.resolve('./services/' + name + '.ts')];
	}
	const filename = load.resolve('./services/adminApi.ts');
	require.cache[filename] = {
		filename,
		loaded: true,
		exports: { adminApiEnabled: true, movieRequest, aiGatewayRequest },
	};
	const { embeddingText } = load('./services/movies/embeddings.ts');
	const { withAiCaller } = load('./services/aiUsage.ts');
	const { findSimilarHistory } = load('./services/movies/similar.ts');
	function seed({ id, type }, value, checkedAt = Date.now()) {
		const text = embeddingText(source(id), type);
		const hash = createHash('sha1').update(text).digest('hex').slice(0, 16);
		const entry = { hash, vector: vector(value) };
		if (checkedAt !== null) entry.checkedAt = checkedAt;
		saved.set(prefix + type + ':' + id, entry);
	}
	function find(items, candidates) {
		return withAiCaller({ platform: 'discord', id: 'fixture' }, () =>
			findSimilarHistory({ historyItems: items }, candidates),
		);
	}
	return { saved, reads, details, writes, charges, seed, find, mock };
}

async function benchmark(count, ms, legacy) {
	const { seed, find, details, reads, charges, writes } = fixture(ms);
	const items = history(count);
	const candidate = movie(count + 1);
	for (const item of [...items, candidate]) {
		seed(item, item.id / candidate.id, legacy ? null : Date.now());
	}
	for (const run of ['cold', 'warm']) {
		const start = performance.now();
		const result = await find(items, [candidate]);
		console.log({
			run,
			legacy,
			count,
			ms,
			elapsedMs: Math.round(performance.now() - start),
			top5: result.get(candidate.id)?.map((item) => item.id),
			details: details.length,
			cache: reads.length,
			keys: reads.flat().length,
			ai: charges.length,
			writes: writes.length,
		});
		details.length = reads.length = charges.length = writes.length = 0;
	}
}

if (require.main === module) {
	const count = Number(process.argv[2] || 120);
	benchmark(count, Number(process.argv[3] || 30), process.argv[4] === 'legacy');
}
module.exports = { fixture, history, movie, prefix, vector };
