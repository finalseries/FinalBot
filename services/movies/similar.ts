import type { Json } from '../types.ts';
import type { HistoryItem, Taste } from './types.ts';
const tmdb: import('./tmdb.ts').Api = require('./tmdb.ts');
const { embeddingsEnabled, loadCache, embeddingText, embed, cachedVector, cosine }: import('./embeddings.ts').Api = require('./embeddings.ts');
const { SYSTEM_CALLER, withAiCaller }: import('../aiUsage.ts').Api = require('../aiUsage.ts');
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');

const log = createLogger('movie');

// For each candidate, the most similar titles in the user's own history (movies and rated shows),
// by content vector. This is the AI's per-movie evidence: "it's like these, which you rated so".
// Experiments showed vectors don't beat the rule ranking at picking candidates, but they find
// genuinely related titles (a sequel's earlier films, an anime film's series), so that is all
// they're used for. Without the admin AI gateway this returns nothing and the AI works from the summary.
const NEIGHBOURS = 5;
const DETAIL_CONCURRENCY = 4;

const keyOf = (type: string, id: number) => `${type}:${id}`;

interface TitleRef {
	type: string;
	id: number;
}

async function textsFor(refs: TitleRef[]) {
	const texts: { key: string; text: string }[] = [];
	const queue = [...refs];
	await Promise.all(
		Array.from({ length: DETAIL_CONCURRENCY }, async () => {
			while (queue.length) {
				const ref = queue.shift() as TitleRef;
				try {
					texts.push({ key: keyOf(ref.type, ref.id), text: embeddingText(await tmdb.fetchEnglishDetails(ref.type, ref.id), ref.type) });
				}
				catch (error) {
					log.warn(`English details for ${keyOf(ref.type, ref.id)} failed:`, error.message);
				}
			}
		}),
	);
	return texts;
}

// History vectors are made once and reused (old titles' text doesn't change); candidates are
// re-checked every run, so an upcoming movie's vector improves as TMDB fills in its details.
async function loadVectors(refs: TitleRef[], refresh: boolean): Promise<Map<string, number[]>> {
	await loadCache(refs.map((ref) => keyOf(ref.type, ref.id)));
	const missing = refresh ? refs : refs.filter((ref) => !cachedVector(keyOf(ref.type, ref.id)));
	if (missing.length) await embed(await textsFor(missing));
	return new Map(refs.map((ref): [string, number[] | null] => [keyOf(ref.type, ref.id), cachedVector(keyOf(ref.type, ref.id))]).filter((pair): pair is [string, number[]] => Boolean(pair[1])));
}

// Resolves to Map(candidate tmdb id -> [{ type, title, rating, similarity }]).
async function findSimilarHistory(taste: Taste, candidateDetails: Json[]): Promise<Map<number, HistoryItem[]>> {
	if (!embeddingsEnabled || !candidateDetails.length) return new Map();
	try {
		// The user's own history is their cost; new releases' vectors are shared by every subscriber.
		const history = await loadVectors(taste.historyItems, false);
		const candidates = await withAiCaller(SYSTEM_CALLER, () =>
			loadVectors(candidateDetails.map((details) => ({ type: 'movie', id: details.id })), true),
		);
		const result = new Map();
		for (const details of candidateDetails) {
			const vector = candidates.get(keyOf('movie', details.id));
			if (!vector) continue;
			result.set(
				details.id,
				taste.historyItems
					.filter((item: Json) => !(item.type === 'movie' && item.id === details.id) && history.has(keyOf(item.type, item.id)))
					.map((item: Json) => ({ ...item, similarity: cosine(vector, history.get(keyOf(item.type, item.id)) as number[]) }))
					.sort((a: Json, b: Json) => b.similarity - a.similarity)
					.slice(0, NEIGHBOURS),
			);
		}
		return result;
	}
	catch (error) {
		// The AI can still judge from the taste summary.
		log.warn('Similar-title lookup failed:', error.message);
		return new Map();
	}
}

const api = {
	findSimilarHistory,
};
module.exports = api;
export type Api = typeof api;
