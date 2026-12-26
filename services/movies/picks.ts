import type { Json } from '../types.ts';
const {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	ContainerBuilder,
	MessageFlags,
	SectionBuilder,
	SeparatorBuilder,
	SeparatorSpacingSize,
	TextDisplayBuilder,
	ThumbnailBuilder,
}: typeof import('discord.js') = require('discord.js');
const { createPicks, quotaLine, canPickAgain, errorKind }: import('../picks.ts').Api = require('../picks.ts');
const { handleAskButton }: import('./ask.ts').Api = require('./ask.ts');
const { aiEnabled }: import('./claude.ts').Api = require('./claude.ts');

// /movie recommend: admin keeps the candidate pools, the quota and the Trakt writes (see admin's
// movie/recommend.py); this file is the Discord side: the card, its buttons and the rating menu.
const SITE_URL = process.env.SITE_URL || 'https://yohaneowo.com';
// The site's smart link: signs in with Discord when signed out, links Discord to a Google account
// when signed in, then lands on the movie page (where Trakt is authorized).
const CONNECT_URL = `${SITE_URL}/connect/discord`;
const ACCENT_COLOR = 0xe5a00d;
// What the command asked for: a genre, a decade, ... (sent to the admin as is).
type Filters = Record<string, Json>;

// TMDB's movie genres, as /movie recommend's choices.
const GENRES: [number, string][] = [
	[28, '动作'], [12, '冒险'], [16, '动画'], [35, '喜剧'], [80, '犯罪'], [99, '纪录'], [18, '剧情'],
	[10751, '家庭'], [14, '奇幻'], [36, '历史'], [27, '恐怖'], [10402, '音乐'], [9648, '悬疑'], [10749, '爱情'],
	[878, '科幻'], [53, '惊悚'], [10752, '战争'], [37, '西部'],
];
const DECADES = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];
const MODE_LABELS: Record<string, string> = { comfort: '猜你喜欢', bridge: '跨出一步', explore: '开新坑', backfill: '补个评分' };

const LIMIT_TEASES = [
	'今天的次数和奖励次数都用完了，先挑一部看吧，明天再来 🎬',
	'额度用完了。推荐不是无限刷的，去看片 👀',
];

const UNRATED_TEASES = [
	(title: string) => `看过了《${title}》却没评分？那我怎么知道你喜不喜欢 🥲 现在补一个：`,
	(title: string) => `《${title}》看完不打分，下次推错可别怪我 😤 选个分数：`,
	(title: string) => `Trakt 上《${title}》一片空白…证据呢 👀 给个分：`,
];

// Why a pick could not be made, as a sentence for the person (null for unexpected errors).
function explain(error: Json) {
	const kind = errorKind(error);
	if (!kind) return null;
	if (kind.status === 404 && kind.code !== 'nothingToPick' && kind.code !== 'pickNotFound') return `还没有你的观影档案。点这个链接用 Discord 登录网站、授权 Trakt，弄好再回来按一次：${CONNECT_URL}`;
	if (kind.status === 403) return `这个功能要先授权 Trakt（想看、看过了会直接写进你的 Trakt）。点这个链接，到观影页按「授权 Trakt」：${CONNECT_URL}`;
	if (kind.status === 429) return LIMIT_TEASES[Math.floor(Math.random() * LIMIT_TEASES.length)];
	if (kind.code === 'nothingToPick') return '这个条件下找不到可以推荐的片，换个类型或年代试试。';
	if (kind.code === 'pickNotFound') return '找不到这则推荐的记录。';
	if (kind.status === 502) return `Trakt 不认这个授权了，请到观影页重新授权：${CONNECT_URL}`;
	if (kind.status === 503) return 'Trakt 或 TMDB 暂时连不上，稍后再试。';
	return null;
}

// What the admin is doing while a pick takes a while (first call of the day builds the pools).
const STAGE_TEXT: Record<string, string> = {
	lists: '⏳ 正在读取你的 Trakt 记录（看过、评分、想看）…',
	profile: '⏳ 正在整理口味画像（TMDB 详情）…',
	pools: '⏳ 正在建候选池：舒适区 / 跨出一步 / 开新坑…',
	card: '⏳ 正在挑片…',
};
const { saved, recommend, replyWithPick, rememberMessage, handleInteraction } = createPicks('movie', STAGE_TEXT, cardMessage, explain, UNRATED_TEASES);

function cardText(card: Json, filters: Filters) {
	const meta = [
		card.genres?.length ? card.genres.slice(0, 3).join(' / ') : null,
		card.runtime ? `${card.runtime} 分钟` : null,
		card.director ? `导演 ${card.director}` : null,
		card.cast?.length ? `主演 ${card.cast.join('、')}` : null,
	].filter(Boolean);
	const asked = [
		filters.genre ? GENRES.find(([id]) => id === filters.genre)?.[1] : null,
		filters.decade ? `${filters.decade} 年代` : null,
		filters.maxRuntime ? `${filters.maxRuntime} 分钟内` : null,
	].filter(Boolean);
	const original = card.originalTitle && card.originalTitle !== card.title ? ` ${card.originalTitle}` : '';
	const score = card.voteAverage != null ? `TMDB ${Number(card.voteAverage).toFixed(1)}${card.voteCount ? `（${card.voteCount.toLocaleString('en-US')} 票）` : ''}` : null;
	return [
		card.mode === 'backfill'
			? `## ✍️ 补个评分 · 你看过但没在 Trakt 评分${asked.length ? `\n-# 条件：${asked.join(' · ')}` : ''}`
			: `## 🎲 随机推荐 · ${MODE_LABELS[card.mode] ?? card.mode}${asked.length ? `\n-# 条件：${asked.join(' · ')}` : ''}`,
		`### [《${card.title}》](https://www.themoviedb.org/movie/${card.tmdbId})${card.year ? `（${card.year}）` : ''}${original}`,
		meta.length ? `-# ${meta.join(' · ')}` : null,
		`> ${card.reason}${card.ai ? ' ✨' : ''}${card.inWatchlist ? '\n> 已在你的想看列表' : ''}`,
		card.overview ? (card.overview.length > 300 ? `${card.overview.slice(0, 300)}…` : card.overview) : null,
		[score, card.mode === 'backfill' ? '评完分这次不算额度' : null, card.usedBonus ? '这次用了 1 次奖励次数' : null, quotaLine(card)].filter(Boolean).map((text) => `-# ${text}`).join('\n'),
	]
		.filter(Boolean)
		.join('\n');
}

// Buttons carry the pick and its owner, so only the person who asked can press them.
function buttons(card: Json, userId: string, chosen: string | null) {
	const id = (action: string) => `pick:${action}:${card.pickId}:${userId}`;
	const style = (action: string, active: import('discord.js').ButtonStyle) => (chosen === action ? ButtonStyle.Success : active);
	const main = card.mode === 'backfill'
		? [new ButtonBuilder().setCustomId(id('rateprompt')).setLabel('评分').setEmoji('✍️').setStyle(style('rateprompt', ButtonStyle.Primary)).setDisabled(Boolean(chosen))]
		: [
			new ButtonBuilder().setCustomId(id('want')).setLabel('想看').setEmoji('👍').setStyle(style('want', ButtonStyle.Primary)).setDisabled(Boolean(chosen)),
			new ButtonBuilder().setCustomId(id('seen')).setLabel('看过了').setEmoji('✅').setStyle(style('seen', ButtonStyle.Secondary)).setDisabled(Boolean(chosen)),
		];
	return new ActionRowBuilder<import('discord.js').ButtonBuilder>().addComponents(
		...main,
		new ButtonBuilder().setCustomId(id('next')).setLabel('换一部').setEmoji('🔁').setStyle(ButtonStyle.Secondary).setDisabled(Boolean(chosen) || !canPickAgain(card)),
		// Anyone with a profile may ask; the answer uses the asker's own taste and is private.
		...(aiEnabled ? [new ButtonBuilder().setCustomId(id('ask')).setLabel('AI 怎么看').setEmoji('💬').setStyle(ButtonStyle.Secondary)] : []),
		new ButtonBuilder().setLabel('Trakt').setEmoji('🔗').setStyle(ButtonStyle.Link).setURL(card.traktUrl ?? `https://trakt.tv/search?query=${encodeURIComponent(card.originalTitle ?? card.title)}`),
	);
}

function cardMessage(card: Json, filters: Filters, userId: string, chosen: string | null = null) {
	const text = new TextDisplayBuilder().setContent(cardText(card, filters));
	const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
	if (card.poster) container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text).setThumbnailAccessory(new ThumbnailBuilder().setURL(card.poster)));
	else container.addTextDisplayComponents(text);
	container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
	container.addActionRowComponents(buttons(card, userId, chosen));
	// content is cleared explicitly: the reply may be holding a text status, and a Components V2
	// message must not carry content (Discord answers "Invalid Form Body" otherwise).
	return { content: '', embeds: [], components: [container], flags: MessageFlags.IsComponentsV2 as typeof MessageFlags.IsComponentsV2 };
}

// Buttons (pick:want / pick:seen / pick:next) and the rating menu (pick:rate).
async function handlePickInteraction(interaction: import('discord.js').ButtonInteraction | import('discord.js').StringSelectMenuInteraction) {
	const [, action, pickId] = interaction.customId.split(':');
	if (action === 'ask') {
		const asked = saved.get(pickId)?.card;
		if (!asked) {
			await interaction.reply({ content: '这张卡片太旧了，找不到它的资料；再 `/movie recommend` 一次吧。', flags: MessageFlags.Ephemeral });
			return;
		}
		await handleAskButton(interaction as import('discord.js').ButtonInteraction, asked.tmdbId, { title: asked.title, reason: asked.reason });
		return;
	}
	return handleInteraction(interaction);
}

const api = { GENRES, DECADES, recommend, replyWithPick, rememberMessage, explain, handlePickInteraction };
module.exports = api;
export type Api = typeof api;
