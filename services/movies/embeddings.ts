import type { Json } from '../types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const { readCache, writeCache }: import('./store.ts').Api = require('./store.ts');
const { callAi, aiEnabled }: import('../aiUsage.ts').Api = require('../aiUsage.ts');

// Content vectors for movies and TV shows (Voyage AI). A title's vector depends only on its TMDB
// text, never on anyone's ratings, so each is computed once and shared by every subscriber; it is
// recomputed only when that text changes (e.g. an upcoming movie gets a fuller synopsis) or the
// model/dimensions change. Persisted in admin; the local copy is disposable. Requests go through
// admin's AI gateway, which holds the Voyage key and records each billed call.
const MODEL = process.env.MOVIE_EMBEDDING_MODEL || 'voyage-3.5';
const DIMENSIONS = 512;
// Accounts without a payment method are limited to ~10K tokens/minute, so batches stay small
// and rate-limit answers are waited out.
const MAX_BATCH_TOKENS = 8000;
const MAX_BATCH_ITEMS = 64;
const RATE_LIMIT_WAIT_MS = 65 * 1000;
const normalRequest = { maxAttempts: 5, timeoutMs: 70 * 1000 };
// An optional recheck already has usable vectors. Never wait out a rate limit for it.
const historyRecheck = { maxAttempts: 1, timeoutMs: 3000 };
const MAX_OVERVIEW_LENGTH = 1200;
// A lookup spends at most one extra wave of TMDB requests on old titles.
const HISTORY_CHECK_LIMIT = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_CHECK_INTERVAL_MS = 90 * DAY_MS;

interface CachedEmbedding {
	hash: string;
	vector: number[];
	checkedAt?: number;
}
const cache: { items: Record<string, CachedEmbedding> } = { items: {} };
const attempted = new WeakMap<CachedEmbedding, number>();
const cacheKey = (key: string) => MODEL + ':' + DIMENSIONS + ':' + key;
const inFlight = new Map<string, Promise<void>>();

function validVector(vector: number[]) {
	return Array.isArray(vector) && vector.length === DIMENSIONS && vector.every(Number.isFinite) && vector.some(Boolean);
}

async function loadCache(keys: string[]) {
	const missing = keys.filter((key) => !cache.items[key]);
	if (!missing.length) return;
	const saved = await readCache('embeddings', missing.map(cacheKey));
	for (const key of missing) {
		// A slow read must never replace a newer candidate vector. Corrupt data is not a
		// confirmed miss either: fail the optional lookup instead of billing for a replacement.
		if (cache.items[key] || !Object.hasOwn(saved, cacheKey(key))) continue;
		const entry = saved[cacheKey(key)];
		if (typeof entry?.hash !== 'string' || !/^[a-f0-9]{16}$/.test(entry.hash) || !validVector(entry.vector)) {
			throw new Error('Invalid cached movie embedding');
		}
		cache.items[key] = entry;
	}
}

// The text a vector is made from, from English TMDB details (the most complete language, and the
// one Trakt titles use). type is 'movie' or 'tv'.
function embeddingText(details: Json, type: string) {
	const isTv = type === 'tv';
	const title = isTv ? details.name : details.title;
	const year = (isTv ? details.first_air_date : details.release_date)?.slice(0, 4);
	const keywords = (isTv ? details.keywords?.results : details.keywords?.keywords) ?? [];
	const makers = isTv
		? (details.created_by ?? []).map((person: Json) => person.name)
		: (details.credits?.crew ?? []).filter((person: Json) => person.job === 'Director').map((person: Json) => person.name);
	return [
		`${isTv ? 'TV series' : 'Movie'}: ${title}${year ? ` (${year})` : ''}`,
		`Original language: ${details.original_language ?? 'unknown'}`,
		`Genres: ${(details.genres ?? []).map((genre: Json) => genre.name).join(', ') || 'unknown'}`,
		keywords.length ? `Keywords: ${keywords.slice(0, 20).map((keyword: Json) => keyword.name).join(', ')}` : null,
		makers.length ? `${isTv ? 'Created by' : 'Directed by'}: ${makers.join(', ')}` : null,
		`Cast: ${(details.credits?.cast ?? []).slice(0, 6).map((person: Json) => person.name).join(', ') || 'unknown'}`,
		details.tagline ? `Tagline: ${details.tagline}` : null,
		`Overview: ${(details.overview ?? '').slice(0, MAX_OVERVIEW_LENGTH) || 'none'}`,
	]
		.filter(Boolean)
		.join('\n');
}

function hashText(text: string) {
	return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
}

// Rough token count, only to keep batches under the per-minute limit.
function estimateTokens(text: string) {
	return Math.ceil(text.length / 3);
}

// A title to embed: its key (movie:603) and the text that describes it.
interface EmbeddingItem {
	key: string;
	text: string;
}

// Rate-limited attempts aren't billed (admin doesn't record them); they're waited out here.
async function requestEmbeddings(texts: string[], { maxAttempts, timeoutMs }: typeof normalRequest): Promise<number[][]> {
	for (let attempt = 1; ; attempt++) {
		const { status, body: payload } = await callAi('embeddings', {
			feature: 'movie-embedding',
			timeoutMs,
			body: { input: texts, model: MODEL, input_type: 'document', output_dimension: DIMENSIONS },
		});
		if (status === 429 && attempt < maxAttempts) {
			console.warn(`[movie] Voyage rate limit hit; waiting ${RATE_LIMIT_WAIT_MS / 1000}s (attempt ${attempt})`);
			await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
			continue;
		}
		if (status == null) throw new Error('Voyage unreachable');
		if (status < 200 || status >= 300) throw new Error(`Voyage returned HTTP ${status}: ${payload?.detail ?? 'no details'}`);
		return payload.data.sort((a: Json, b: Json) => a.index - b.index).map((item: Json) => item.embedding);
	}
}

async function writeBatch(batch: EmbeddingItem[], policy: typeof normalRequest) {
	// A history check also persists the check date for unchanged titles. Use the same
	// per-key write reservation so a timestamp update cannot overwrite a newer vector.
	const changed = batch.filter(({ key, text }) => cache.items[key]?.hash !== hashText(text));
	const vectors = changed.length ? await requestEmbeddings(changed.map((item) => item.text), policy) : [];
	if (vectors.length !== changed.length || !vectors.every(validVector)) throw new Error('Invalid movie embedding response');
	changed.forEach((item, index) => {
		// 4 decimals keep the file small without changing similarities in any meaningful way.
		cache.items[item.key] = { hash: hashText(item.text), vector: vectors[index].map((value) => Math.round(value * 1e4) / 1e4) };
	});
	for (const { key } of batch) cache.items[key] = { ...cache.items[key], checkedAt: Date.now() };
	await writeCache('embeddings', Object.fromEntries(batch.map((item) => [cacheKey(item.key), cache.items[item.key]])));
	if (changed.length) console.log(`[movie] Embedded ${changed.length} title(s) with ${MODEL}`);
}

async function writeEmbeddings(pending: EmbeddingItem[], policy = normalRequest) {
	let batch: EmbeddingItem[] = [];
	let batchTokens = 0;
	let work = Promise.resolve();
	// Reserve all keys now, but release each batch as soon as its own write finishes.
	const enqueue = () => {
		if (!batch.length) return;
		const items = batch;
		work = work.then(() => writeBatch(items, policy)).finally(() => {
			for (const { key } of items) inFlight.delete(key);
		});
		for (const { key } of items) inFlight.set(key, work);
		batch = [];
		batchTokens = 0;
	};
	for (const item of pending) {
		const tokens = estimateTokens(item.text);
		if (batchTokens + tokens > MAX_BATCH_TOKENS || batch.length >= MAX_BATCH_ITEMS) enqueue();
		batch.push(item);
		batchTokens += tokens;
	}
	enqueue();
	await work;
}

// Other subscribers may have filled a miss while TMDB was responding. Share overlapping
// paid work, then re-check the cache before sending any texts.
async function embedPending(items: EmbeddingItem[], refresh: boolean) {
	while (items.some(({ key }) => inFlight.has(key))) {
		// A different caller's failure leaves a miss for this caller to handle.
		await Promise.allSettled(items.map(({ key }) => inFlight.get(key)));
	}
	const pending = items.filter(({ key, text }) => {
		const entry = cache.items[key];
		if (!entry) return true;
		if (!refresh) return false;
		if (entry.hash !== hashText(text)) return true;
		// Even an unchanged candidate supersedes a slower history check in this process.
		cache.items[key] = { ...entry, checkedAt: Date.now() };
		return false;
	});
	if (pending.length) await writeEmbeddings(pending);
}

// Candidates always supply current English text, including when their vector is already local.
async function embed(items: EmbeddingItem[]) {
	await loadCache(items.map((item) => item.key));
	await embedPending(items, true);
	return new Map(items.map((item) => [item.key, cache.items[item.key].vector]));
}

// The taste profile has no English text revision. Check oldest entries first, including
// legacy entries without a date. A failed check leaves the last usable vector intact.
async function embedHistory<T>(titles: Map<string, T>, textsFor: (refs: T[]) => Promise<EmbeddingItem[]>, candidates: Set<string>) {
	await loadCache([...titles.keys()]);
	const missing = [...titles].filter(([key]) => !cache.items[key]).map(([, ref]) => ref);
	if (missing.length) await embedPending(await textsFor(missing), false);

	const now = Date.now();
	const lastAttempt = (key: string) => attempted.get(cache.items[key]) ?? cache.items[key].checkedAt ?? 0;
	const due = [...titles].filter(([key]) => {
		const entry = cache.items[key];
		if (!entry || candidates.has(key) || inFlight.has(key)) return false;
		const checked = entry.checkedAt;
		if (checked && checked <= now && now - checked < HISTORY_CHECK_INTERVAL_MS) return false;
		return !attempted.has(entry) || now - lastAttempt(key) >= DAY_MS;
	}).sort(([a], [b]) => lastAttempt(a) - lastAttempt(b)).slice(0, HISTORY_CHECK_LIMIT);
	if (!due.length) return;
	// Reserve before awaiting details. Back off on failures without recording a successful
	// check, and skip a slow result if another lookup refreshed the key in the meantime.
	const snapshot = new Map(due.map(([key]) => [key, cache.items[key]]));
	for (const entry of snapshot.values()) attempted.set(entry, now);
	try {
		const texts = await textsFor(due.map(([, ref]) => ref));
		const ready = texts.filter(({ key }) => cache.items[key] === snapshot.get(key) && !inFlight.has(key));
		if (ready.length) await writeEmbeddings(ready, historyRecheck);
	}
	catch (error) {
		console.warn('[movie] History vector check failed:', error.message);
	}
}

// Vectors already in the cache, without fetching anything (keys like 'movie:603').
function cachedVector(key: string): number[] | null {
	return cache.items[key]?.vector ?? null;
}

function cosine(a: Json, b: Json) {
	let dot = 0;
	let normA = 0;
	let normB = 0;
	for (let i = 0; i < a.length; i++) {
		dot += a[i] * b[i];
		normA += a[i] * a[i];
		normB += b[i] * b[i];
	}
	return dot / Math.sqrt(normA * normB);
}

const api = {
	embeddingsEnabled: aiEnabled,
	embeddingText,
	embed,
	embedHistory,
	cachedVector,
	cosine,
};
module.exports = api;
export type Api = typeof api;
