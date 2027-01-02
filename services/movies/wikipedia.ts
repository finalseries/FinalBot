import type { Json } from '../types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const { movieRequest }: import('../adminApi.ts').Api = require('../adminApi.ts');
const { readCache, writeCache }: import('./store.ts').Api = require('./store.ts');
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');

const log = createLogger('movie');

// Which special formats a movie was made in (IMAX, Dolby Cinema, 4DX, ScreenX…). No format
// owner's site can be read by a bot (IMAX, CJ 4DPLEX and IMDb all block it), but the English
// Wikipedia article of a big release usually says it in its release section. Here we only pick
// out the sentences that mention a format; the AI (judge.ts) decides from them which formats the
// film was really released in, so passing mentions ("beat the IMAX record of…") don't count.
// TMDB details carry the Wikidata id, which leads to the right article without guessing titles.

// Formats are often announced close to release, so cached results are refreshed after this.
const CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_SENTENCES = 6;
const MAX_SENTENCE_LENGTH = 300;
const FORMAT_PATTERN = /\bIMAX\b|Dolby Cinema|Dolby Vision|\b4DX\b|ScreenX|MX4D|D-?BOX|RealD|\b3D\b|\b70 ?mm\b|high frame rate|\bHFR\b|premium large format/i;

const cache: Record<string, Json> = {};
async function loadCache(id: number) {
	if (!cache[id]) Object.assign(cache, await readCache('wikipedia', [String(id)]));
	return cache;
}
// Admin makes the request (POST /sources/wikipedia): it serializes Wikimedia calls, spaces them out
// and retries once when rate-limited, for every caller at once.
async function wikimedia(url: string) {
	const { status, body } = await movieRequest('POST', '/sources/wikipedia', { url }, 30000);
	if (body == null) throw new Error(`Wikimedia answered HTTP ${status}`);
	return body;
}

async function englishTitle(wikidataId: string) {
	const data = await wikimedia(`https://www.wikidata.org/w/api.php?action=wbgetentities&props=sitelinks&sitefilter=enwiki&format=json&ids=${encodeURIComponent(wikidataId)}`);
	return data.entities?.[wikidataId]?.sitelinks?.enwiki?.title ?? null;
}

async function articleText(title: string) {
	const data = await wikimedia(
		`https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(title)}`,
	);
	return Object.values<Json>(data.query?.pages ?? {})[0]?.extract ?? '';
}

function formatSentences(text: string) {
	return [
		...new Set(
			text
				.split(/(?<=[.!?])\s+|\n+/)
				.map((sentence: string) => sentence.trim())
				.filter((sentence: string) => sentence && FORMAT_PATTERN.test(sentence))
				.map((sentence: string) => sentence.slice(0, MAX_SENTENCE_LENGTH)),
		),
	].slice(0, MAX_SENTENCES);
}

// The Wikipedia sentences about formats for a movie (TMDB details with external_ids), cached.
// Resolves to { sentences, hash } — sentences is empty when there's no article or no mention.
async function fetchFormatSentences(details: Json) {
	const store = await loadCache(details.id);
	const cached = store[details.id];
	if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached;

	let sentences: string[] = [];
	const wikidataId = details.external_ids?.wikidata_id;
	if (wikidataId) {
		const title = await englishTitle(wikidataId);
		if (title) sentences = formatSentences(await articleText(title));
	}
	const entry = {
		sentences,
		hash: sentences.length ? crypto.createHash('sha1').update(sentences.join('\n')).digest('hex').slice(0, 12) : null,
		fetchedAt: Date.now(),
	};
	store[details.id] = entry;
	await writeCache('wikipedia', { [details.id]: entry });
	return entry;
}

// The "Production" and "Reception" sections of a movie's English Wikipedia article (for 「AI 怎么看」),
// each cut to a length worth sending; empty strings when there's no article or no such section.
// Reception often quotes the Rotten Tomatoes score and critics' consensus.
type SectionName = 'production' | 'reception';

const SECTION_LENGTHS: Record<SectionName, number> = { production: 1200, reception: 1800 };
const SECTION_PATTERNS = {
	production: /^(production|development|filming|writing|pre-production|casting)/i,
	reception: /^(reception|critical (response|reception)|release and reception|response)/i,
};

async function fetchArticleSections(details: Json) {
	const sections: Record<SectionName, string> = { production: '', reception: '' };
	const wikidataId = details.external_ids?.wikidata_id;
	const title = wikidataId ? await englishTitle(wikidataId) : null;
	if (!title) return sections;
	// Plain-text extracts mark sections as "== Heading ==" lines.
	const parts = (await articleText(title)).split(/^==+\s*(.+?)\s*==+\s*$/m);
	for (let index = 1; index < parts.length; index += 2) {
		const heading = parts[index];
		const body = parts[index + 1]?.trim() ?? '';
		for (const [key, pattern] of Object.entries(SECTION_PATTERNS) as [SectionName, RegExp][]) {
			if (pattern.test(heading) && body && sections[key].length < SECTION_LENGTHS[key]) {
				sections[key] = `${sections[key]}\n${body}`.trim().slice(0, SECTION_LENGTHS[key]);
			}
		}
	}
	return sections;
}

// Like fetchFormatSentences, but a failure (Wikipedia down, rate-limited) just means no data.
async function formatSentencesOrNone(details: Json) {
	try {
		return await fetchFormatSentences(details);
	}
	catch (error) {
		log.warn(`Wikipedia formats for ${details.id} failed:`, error.message);
		return { sentences: [], hash: null };
	}
}

const api = {
	formatSentencesOrNone,
	fetchArticleSections,
};
module.exports = api;
export type Api = typeof api;
