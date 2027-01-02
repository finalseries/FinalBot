import type { AiCaller, Json } from '../types.ts';
import type { MovieRecord, Subscriber } from './types.ts';
const { MessageFlags }: typeof import('discord.js') = require('discord.js');
const tmdb: import('./tmdb.ts').Api = require('./tmdb.ts');
const store: import('./store.ts').Api = require('./store.ts');
const { loadTaste, describeTaste }: import('./taste.ts').Api = require('./taste.ts');
const { findSimilarHistory }: import('./similar.ts').Api = require('./similar.ts');
const { fetchArticleSections }: import('./wikipedia.ts').Api = require('./wikipedia.ts');
const { aiEnabled, callText }: import('./claude.ts').Api = require('./claude.ts');
const { withAiCaller }: import('../aiUsage.ts').Api = require('../aiUsage.ts');
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');

const log = createLogger('movie');

// The 「💬 AI 怎么看」 button on a recommendation: what the card doesn't say, from material the AI
// is handed (most of these films are newer than its training, so nothing comes from its memory):
// where it might not suit this user, what to know first (sequel? adaptation?), what critics and
// audiences say (Wikipedia's reception section often quotes Rotten Tomatoes), and how the user
// rated the director's / leads' other films. Answered privately; recorded in the AI call log as
// movie-ask under the user who pressed it.
const MODEL = process.env.MOVIE_AI_MODEL || 'claude-sonnet-5-5';
const MAX_ASKS_PER_DAY = Number(process.env.MOVIE_ASK_PER_DAY) || 20;
// Pressing again shortly after shows the same answer instead of paying for a new one.
const ANSWER_CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_REVIEWS = 3;
const MAX_REVIEW_LENGTH = 300;
const MAX_LEADS = 3;
const MAX_MESSAGE_LENGTH = 2000;

const SYSTEM_PROMPT = `你是一位懂电影、也了解这位用户口味的朋友。用户正在看你之前推荐的一部电影的卡片，按了「AI 怎么看」，想多了解一点再决定要不要去看。

卡片上已经写了：片名、上映日期、类型、片长、导演、推荐理由、特殊版本，以及片中用户喜欢的影人和评分。这些不要重复。

请根据下面提供的资料，写用户在卡片上看不到、但对决定有帮助的内容，分成这几项（某项没有资料就整项省略，不要硬凑）：
🎭 可能不对胃口的地方：对照用户评分低的作品，老实说这部片哪里可能踩雷。没有明显风险就说「看不出明显的雷」。
📚 看之前知道一下：是不是续集、需不需要先看前作、改编自什么、风格和节奏偏向哪一种。
🗣️ 大家怎么说：影评和观众评价的重点，包括称赞和批评的地方。资料里有烂番茄分数或影评共识就带上。
🎥 主创的其他作品：导演或主演过去的作品里，用户看过并评分的有哪些、给了几分。

规则：
- 只能根据提供的资料。这部片多半比你的训练资料还新，资料里没有的事不要编，也不要用「据说」带过。
- 不剧透：不提剧情转折和结局。
- 用「你」称呼用户，口吻像朋友聊天，诚实，好坏都讲。
- 全部用简体中文，除了片名和人名不夹英文。每项一到两句，整则 200 字以内。
- 每项用上面的表情符号和标题开头，项目之间空一行；不要加总标题或结语。`;

let askDay = '';
const askCounts = new Map<string, number>();
const answers = new Map<string, { text: string; at: number }>();
const pending = new Map<string, Promise<string>>();

function reserveAsk(userId: string) {
	const day = new Date().toISOString().slice(0, 10);
	if (day !== askDay) {
		askCounts.clear();
		askDay = day;
	}
	const count = askCounts.get(userId) ?? 0;
	if (count >= MAX_ASKS_PER_DAY) return false;
	askCounts.set(userId, count + 1);
	return true;
}

// Each source is optional: a missing article or a TMDB hiccup just leaves that part out.
async function optional<T>(promise: Promise<T>, fallback: T): Promise<T> {
	return promise.catch((error) => {
		log.warn('AI 怎么看: a source failed:', error.message);
		return fallback;
	});
}

async function buildPrompt(subscriber: Subscriber, details: Json, record: Pick<MovieRecord, 'reason'>) {
	const taste = await loadTaste(subscriber.userId);
	if (!taste) throw new Error('No taste profile yet (first statistics sync not finished).');
	const [similar, sections, reviews, collection] = await Promise.all([
		optional(findSimilarHistory(taste, [details]).then((map) => map.get(details.id) ?? []), []),
		optional(fetchArticleSections(details), { production: '', reception: '' }),
		optional(tmdb.fetchReviews(details.id), []),
		details.belongs_to_collection ? optional(tmdb.fetchCollection(details.belongs_to_collection.id), []) : [],
	]);

	const peopleLines = [
		...tmdb.directors(details).map((person) => ({ person, role: '导演' })),
		...tmdb.topCast(details, MAX_LEADS).map((person) => ({ person, role: '主演' })),
	]
		.map(({ person, role }) => {
			const films = (taste.people.get(person.id)?.films ?? []).filter((film: Json) => film.id !== details.id);
			return films.length ? `${role} ${person.name}：${films.map((film: Json) => `${film.title} ${film.rating} 分`).join('、')}` : null;
		})
		.filter(Boolean);
	const similarLine = similar
		.map((item: Json) => `${item.title}（${item.type === 'tv' ? '剧集' : '电影'}，${item.rating == null ? '看过未评分' : `评分 ${item.rating}`}）`)
		.join('；');
	const collectionLine = collection.length
		? `属于「${details.belongs_to_collection.name}」系列：` +
			collection
				.map((part: Json) => {
					const rating = taste.ratingByTmdb.get(part.id);
					const mark = part.id === details.id ? '（就是这部）' : rating != null ? `（用户评分 ${rating}）` : taste.seenIds.has(part.id) ? '（用户看过）' : '';
					return `${part.title}（${String(part.release_date ?? '').slice(0, 4) || '未定'}）${mark}`;
				})
				.join('、')
		: details.belongs_to_collection ? `属于「${details.belongs_to_collection.name}」系列，暂无其他作品的资料` : '不属于系列作品';
	const keywords = (details.keywords?.keywords ?? []).slice(0, 12).map((keyword: Json) => keyword.name);
	const reviewLines = reviews
		.slice(0, MAX_REVIEWS)
		.map((review: Json) => `- ${review.author_details?.rating ? `（${review.author_details.rating}/10）` : ''}${review.content.replace(/\s+/g, ' ').slice(0, MAX_REVIEW_LENGTH)}`);

	return [
		'## 用户的口味',
		describeTaste(taste),
		similarLine ? `和这部片最像的、用户看过的作品：${similarLine}` : null,
		peopleLines.length ? `导演 / 主演的其他作品中用户评过分的：\n${peopleLines.join('\n')}` : '导演 / 主演的其他作品，用户都没有评过分',
		'',
		'## 这部片',
		`${details.title}（${details.original_title}，${String(details.release_date ?? '').slice(0, 4)}），原始语言 ${details.original_language}`,
		`卡片上的推荐理由（不要重复）：${record.reason ?? '无'}`,
		`简介：${details.overview || '无'}`,
		keywords.length ? `关键词：${keywords.join(', ')}` : null,
		collectionLine,
		sections.production ? `维基百科「制作」段落：${sections.production}` : '维基百科没有「制作」段落',
		sections.reception ? `维基百科「评价」段落：${sections.reception}` : '维基百科没有「评价」段落',
		reviewLines.length ? `TMDB 观众评论摘录：\n${reviewLines.join('\n')}` : 'TMDB 没有观众评论',
	]
		.filter((line) => line !== null)
		.join('\n');
}

async function answer(interaction: import('discord.js').ButtonInteraction, subscriber: Subscriber, tmdbId: number | string, record: Pick<MovieRecord, 'reason'>) {
	const details = await tmdb.fetchMovieDetails(tmdbId);
	const caller: AiCaller = {
		platform: 'discord',
		id: interaction.user.id,
		name: interaction.user.globalName ?? interaction.user.username,
		avatarUrl: interaction.user.displayAvatarURL({ size: 64 }),
		trigger: 'button',
	};
	const text = await withAiCaller(caller, async () =>
		callText({ model: MODEL, system: SYSTEM_PROMPT, prompt: await buildPrompt(subscriber, details, record), feature: 'movie-ask', maxTokens: 1200 }),
	);
	return `### 💬 AI 怎么看《${details.title}》\n${text}\n-# 资料来自 TMDB、维基百科`.slice(0, MAX_MESSAGE_LENGTH);
}

// Button customId movie:ask:<tmdbId>.
// fallbackRecord: for a /movie recommend card, which has no daily record (title and reason).
async function handleAskButton(interaction: import('discord.js').ButtonInteraction, tmdbId: number | string, fallbackRecord: Pick<MovieRecord, 'title' | 'reason'> | null = null) {
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	const userId = interaction.user.id;
	if (!aiEnabled) {
		await interaction.editReply({ content: 'AI 还没有设定好。' });
		return;
	}
	const record = (await store.userMovies(userId))[tmdbId] ?? fallbackRecord;
	const subscriber = await store.getSubscriber(userId);
	if (!subscriber || !record) {
		await interaction.editReply({ content: '找不到这则推荐的记录。' });
		return;
	}

	const key = `${userId}:${tmdbId}`;
	const now = Date.now();
	// Answers are inserted in completion order, so only the expired prefix needs visiting.
	for (const [id, entry] of answers) {
		if (now - entry.at < ANSWER_CACHE_MS) break;
		answers.delete(id);
	}
	const cached = answers.get(key);
	if (cached) {
		await interaction.editReply({ content: cached.text });
		return;
	}
	let request = pending.get(key);
	if (!request) {
		if (!reserveAsk(userId)) {
			await interaction.editReply({ content: `今天已经问了 ${MAX_ASKS_PER_DAY} 次，明天再来吧。` });
			return;
		}
		request = answer(interaction, subscriber, tmdbId, record)
			.then((text) => {
				answers.set(key, { text, at: Date.now() });
				return text;
			})
			.finally(() => pending.delete(key));
		pending.set(key, request);
	}

	const [text] = await Promise.all([
		request.catch((error) => {
			log.warn(`AI 怎么看 for ${tmdbId} failed:`, error.message);
			return '暂时没办法回答，请稍后再试。';
		}),
		interaction.editReply({ content: '💬 正在整理这部片的资料和评价，大约需要 10–20 秒…' }),
	]);
	await interaction.editReply(text);
}

const api = {
	handleAskButton,
};
module.exports = api;
export type Api = typeof api;
