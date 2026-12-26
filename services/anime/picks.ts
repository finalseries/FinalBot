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

// /anime recommend: admin keeps the pools, the quota and the Trakt writes (admin's
// movie/anime_recommend.py); this file is the Discord side, shaped like the movie picks
// (services/movies/picks.ts): the card, its buttons and the rating menu. Custom ids start with
// "apick:" so they never collide with the movie cards' "pick:".
const SITE_URL = process.env.SITE_URL || 'https://yohaneowo.com';
const CONNECT_URL = `${SITE_URL}/connect/discord`;
const SETTINGS_URL = `${SITE_URL}/settings`;
const ACCENT_COLOR = 0x6fc3a0;
// What the command asked for: a genre, a decade, ... (sent to the admin as is).
type Filters = Record<string, Json>;
type PickId = string | number;
type Show = (text: string) => Promise<unknown>;

// AniList's genres (the value admin filters on) with their Chinese names.
const GENRES = [
	['Action', '动作'], ['Adventure', '冒险'], ['Comedy', '喜剧'], ['Drama', '剧情'], ['Ecchi', '卖肉'],
	['Fantasy', '奇幻'], ['Horror', '恐怖'], ['Mahou Shoujo', '魔法少女'], ['Mecha', '机战'], ['Music', '音乐'],
	['Mystery', '悬疑'], ['Psychological', '心理'], ['Romance', '恋爱'], ['Sci-Fi', '科幻'], ['Slice of Life', '日常'],
	['Sports', '运动'], ['Supernatural', '超自然'], ['Thriller', '惊悚'],
];
const GENRE_NAMES: Record<string, string> = Object.fromEntries(GENRES);
const DECADES = [1980, 1990, 2000, 2010, 2020];
const FORMATS = [['TV', '电视版'], ['MOVIE', '剧场版'], ['ONA', '网络版']];
const LENGTHS = [['short', '一季内（≤ 13 集）'], ['cour2', '两季长度（14–26 集）'], ['long', '长篇（> 26 集）']];
const FORMAT_NAMES: Record<string, string> = { TV: '电视版', TV_SHORT: '电视短篇', MOVIE: '剧场版', ONA: '网络版' };
const SEASON_NAMES: Record<string, string> = { WINTER: '冬', SPRING: '春', SUMMER: '夏', FALL: '秋' };

const LIMIT_TEASES = [
	'今天的次数和奖励次数都用完了，先挑一部追吧，明天再来 📺',
	'额度用完了。推荐不是无限刷的，去追番 👀',
];

const UNRATED_TEASES = [
	(title: string) => `看完《${title}》却没评分？那我怎么知道你喜不喜欢 🥲 现在补一个：`,
	(title: string) => `《${title}》追完不打分，下次推错可别怪我 😤 选个分数：`,
];

// Why a pick could not be made, as a sentence for the person (null for unexpected errors).
function explain(error: Json) {
	const kind = errorKind(error);
	if (!kind) return null;
	if (kind.status === 404 && kind.code !== 'nothingToPick' && kind.code !== 'pickNotFound') return `还没有你的观影档案。点这个链接用 Discord 登录网站、授权 Trakt，弄好再回来按一次：${CONNECT_URL}`;
	if (kind.status === 403) return `这个功能要先授权 Trakt（想看、看过了会直接写进你的 Trakt）。点这个链接，到观影页按「授权 Trakt」：${CONNECT_URL}`;
	if (kind.status === 429) return LIMIT_TEASES[Math.floor(Math.random() * LIMIT_TEASES.length)];
	if (kind.code === 'nothingToPick') return '这个条件下找不到可以推荐的动漫，换个类型、年代或长度试试。';
	if (kind.code === 'pickNotFound') return '这部在 Trakt 上找不到对应的季，没办法写入。';
	if (kind.status === 502) return `Trakt 不认这个授权了，请到观影页重新授权：${CONNECT_URL}`;
	if (kind.status === 503) return 'Trakt、AniList 或 Bangumi 暂时连不上，稍后再试。';
	return null;
}

const STAGE_TEXT: Record<string, string> = {
	lists: '⏳ 正在读取你的 Trakt 想看与隐藏名单…',
	profile: '⏳ 正在整理你的动漫口味…',
	pools: '⏳ 正在建候选池：续作 / 猜你喜欢 / 跨界 / 新坑 / 新番…',
	card: '⏳ 正在挑一部…',
};
const ignore = () => undefined;
const { saved, recommend, replyWithPick, rememberMessage, markWant, markWatched, unrate, ratingMenu, nextPick } = createPicks('anime', STAGE_TEXT, cardMessage, explain);

function traktNote(target: Json) {
	if (!target) return 'Trakt 上找不到可靠的对应条目，这部只能看链接';
	if (target.seasonNumbers?.length) {
		return `Trakt 将这部拆为第 ${target.seasonNumbers.join('、')} 季，点「想看」会一起加入。`;
	}
	if (target.episodes?.length === 2) {
		const [first, last] = target.episodes;
		return `Trakt 第 ${target.season} 季第 ${first}–${last} 集 ·「想看」和评分按整季计算，「看过了」只记录这些集。`;
	}
	return null;
}

function cardText(card: Json, filters: Filters) {
	const when = card.season && card.year ? `${card.year} ${SEASON_NAMES[card.season] ?? ''}` : card.year ? String(card.year) : null;
	const meta = [
		[FORMAT_NAMES[card.format] ?? card.format, card.episodes ? `${card.episodes} 集` : null, card.status === 'RELEASING' ? '连载中' : null].filter(Boolean).join(' '),
		card.studios?.length ? card.studios.slice(0, 2).join('、') : null,
		card.genres?.length ? card.genres.slice(0, 3).map((g: string) => GENRE_NAMES[g] ?? g).join(' / ') : null,
	].filter(Boolean);
	const asked = [
		filters.genre ? GENRE_NAMES[filters.genre] ?? filters.genre : null,
		filters.decade ? `${filters.decade} 年代` : null,
		filters.format ? FORMATS.find(([value]) => value === filters.format)?.[1] : null,
		filters.length ? LENGTHS.find(([value]) => value === filters.length)?.[1] : null,
		filters.airing ? '只要新番' : null,
	].filter(Boolean);
	const native = card.titleNative && card.titleNative !== card.title ? ` ${card.titleNative}` : '';
	const scores = [
		card.bangumiScore != null ? `Bangumi ${Number(card.bangumiScore).toFixed(1)}` : null,
		card.malScore != null ? `MAL ${Number(card.malScore).toFixed(2)}` : null,
		card.anilistScore != null ? `AniList ${Number(card.anilistScore).toFixed(1)}` : null,
	].filter(Boolean).join(' · ');
	const link = card.links?.bangumi ?? card.links?.anilist;
	const summary = card.summary ? (card.summary.length > 260 ? `${card.summary.slice(0, 260)}…` : card.summary) : null;
	return [
		`## 🎲 动漫推荐 · ${card.modeLabel ?? card.mode}${asked.length ? `\n-# 条件：${asked.join(' · ')}` : ''}`,
		`### [${card.title}](${link})${when ? `（${when}）` : ''}${native}`,
		meta.length ? `-# ${meta.join(' · ')}` : null,
		`> ${card.reason}${card.ai ? ' ✨' : ''}${card.inWatchlist ? '\n> 已在你的想看列表' : ''}`,
		summary,
		[
			scores || null,
			traktNote(card.trakt),
			card.mode === 'airing' && !filters.airing ? `不想在推荐里看到新番？到网站设定关掉：${SETTINGS_URL}` : null,
			card.usedBonus ? '这次用了 1 次奖励次数' : null,
			quotaLine(card),
		].filter(Boolean).map((text) => `-# ${text}`).join('\n'),
	]
		.filter(Boolean)
		.join('\n');
}

// Buttons carry the pick and its owner, so only the person who asked can press them. 想看 needs
// a Trakt target; 看过了 one whose episodes are known.
function buttons(card: Json, userId: string, chosen: string | null) {
	const id = (action: string) => `apick:${action}:${card.pickId}:${userId}`;
	const style = (action: string, active: import('discord.js').ButtonStyle) => (chosen === action ? ButtonStyle.Success : active);
	const row = new ActionRowBuilder<import('discord.js').ButtonBuilder>();
	if (card.trakt) row.addComponents(new ButtonBuilder().setCustomId(id('want')).setLabel('想看').setEmoji('👍').setStyle(style('want', ButtonStyle.Primary)).setDisabled(Boolean(chosen)));
	if (card.trakt?.watchable) row.addComponents(new ButtonBuilder().setCustomId(id('seen')).setLabel('看过了').setEmoji('✅').setStyle(style('seen', ButtonStyle.Secondary)).setDisabled(Boolean(chosen)));
	row.addComponents(new ButtonBuilder().setCustomId(id('next')).setLabel('换一部').setEmoji('🔁').setStyle(ButtonStyle.Secondary).setDisabled(Boolean(chosen) || !canPickAgain(card)));
	if (card.links?.bangumi) row.addComponents(new ButtonBuilder().setLabel('Bangumi').setStyle(ButtonStyle.Link).setURL(card.links.bangumi));
	row.addComponents(new ButtonBuilder().setLabel(card.trakt ? 'Trakt' : 'AniList').setEmoji('🔗').setStyle(ButtonStyle.Link).setURL(card.trakt?.url ?? card.links.anilist));
	return row;
}

function cardMessage(card: Json, filters: Filters, userId: string, chosen: string | null = null) {
	const text = new TextDisplayBuilder().setContent(cardText(card, filters));
	const container = new ContainerBuilder().setAccentColor(ACCENT_COLOR);
	if (card.cover) container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text).setThumbnailAccessory(new ThumbnailBuilder().setURL(card.cover)));
	else container.addTextDisplayComponents(text);
	container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
	container.addActionRowComponents(buttons(card, userId, chosen));
	return { content: '', embeds: [], components: [container], flags: MessageFlags.IsComponentsV2 as typeof MessageFlags.IsComponentsV2 };
}

function ratedMessage(title: string, rating: number | string, pickId: PickId, userId: string, changed: boolean, result: Json = null) {
	const own = result?.own !== false;
	const written = own ? '已标记看过并写进 Trakt。' : '已标记看过。';
	const quota = result?.refunded
		? `这次不算额度，${quotaLine(result)}。`
		: own && !changed && result?.remainingToday != null ? `${quotaLine(result)}。` : '';
	const lead = !own ? `你之前给过《${title}》${rating} 分，` : `${changed ? '改好了' : '记下了'}：《${title}》${rating} 分，`;
	// Trakt keeps the show's rating apart from its seasons'; admin sets it to their average.
	const show = result?.showRating != null ? `整部作品的评分也更新为 ${result.showRating} 分（各季平均）。` : '';
	const actions = own
		? [
			new ButtonBuilder().setCustomId(`apick:rerate:${pickId}:${userId}`).setLabel('修改评分').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
			new ButtonBuilder().setCustomId(`apick:unrate:${pickId}:${userId}`).setLabel('删除评分').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
		]
		: [];
	return { content: `✅ ${lead}${written}${show}${quota}`, components: actions.length ? [new ActionRowBuilder<import('discord.js').ButtonBuilder>().addComponents(...actions)] : [] };
}

async function handleAnimePickInteraction(interaction: import('discord.js').ButtonInteraction | import('discord.js').StringSelectMenuInteraction) {
	const [, action, pickId, ownerId] = interaction.customId.split(':');
	if (interaction.user.id !== ownerId) {
		await interaction.reply({ content: '这是别人的推荐，用 `/anime recommend` 拿一部你自己的。', flags: MessageFlags.Ephemeral });
		return;
	}
	const { card, filters = {} } = saved.get(pickId) ?? {};
	if (action === 'next') return nextPick(interaction, ownerId, filters, pickId);
	if (action === 'rerate') {
		await interaction.update({ content: `换个分数给《${card?.title ?? '这部'}》：`, components: ratingMenu(pickId, ownerId) });
		return;
	}
	if (action === 'cancelrate') {
		await interaction.update({ content: '已取消，没有写入任何东西。', components: [] });
		return;
	}
	if (action === 'unrate') {
		await interaction.deferUpdate();
		let result;
		try {
			result = await unrate(ownerId, pickId);
		}
		catch (error) {
			const text = explain(error);
			if (!text) throw error;
			await interaction.followUp({ content: text, flags: MessageFlags.Ephemeral });
			return;
		}
		console.info(`[anime] Unrated for ${ownerId}: ${result.title ?? pickId}, ${result.remainingToday} left today`);
		await interaction.editReply({
			content: `🗑️ 已删除《${result.title ?? '这部'}》的评分和这次的观看记录，退还的额度也收回了（${quotaLine(result)}）。${result.showRating != null ? `整部作品的评分现在是 ${result.showRating} 分。` : ''}`,
			components: [],
		});
		if (card) await interaction.message?.channel?.messages?.fetch?.(card.messageId).then((m: Json) => m.edit(cardMessage(card, filters, ownerId))).catch(ignore);
		return;
	}
	if (action === 'rate') {
		const rating = Number((interaction as import('discord.js').StringSelectMenuInteraction).values?.[0]);
		const changed = /^✅/.test(interaction.message?.content ?? '') || /换个分数/.test(interaction.message?.content ?? '');
		await interaction.deferUpdate();
		let result;
		try {
			result = await markWatched(ownerId, pickId, rating);
		}
		catch (error) {
			const text = explain(error);
			if (!text) throw error;
			await interaction.followUp({ content: text, flags: MessageFlags.Ephemeral });
			return;
		}
		const title = result?.title ?? card?.title ?? '这部';
		console.info(`[anime] Rated for ${ownerId}: ${title} → ${rating}${changed ? ' (changed)' : ''}${result?.refunded ? ' (refunded)' : ''}`);
		await interaction.editReply(ratedMessage(title, rating, pickId, ownerId, changed, result));
		return;
	}
	await interaction.deferUpdate();
	try {
		if (action === 'want') {
			await markWant(ownerId, pickId);
			console.info(`[anime] Want for ${ownerId}: ${card?.title ?? pickId}`);
			if (card) await interaction.editReply(cardMessage(card, filters, ownerId, 'want'));
			await interaction.followUp({ content: `👍 《${card?.title ?? '这部'}》已加进你的 Trakt 想看列表。` });
		}
		else if (action === 'seen') {
			const result = await markWatched(ownerId, pickId, null);
			const title = result?.title ?? card?.title ?? '这部';
			if (result.rated) {
				console.info(`[anime] Seen for ${ownerId}: ${title} (already rated ${result.rating})`);
				if (card) await interaction.editReply(cardMessage(card, filters, ownerId, 'seen'));
				await interaction.followUp(ratedMessage(title, result.rating, pickId, ownerId, false, result));
			}
			else {
				await interaction.followUp({
					content: UNRATED_TEASES[Math.floor(Math.random() * UNRATED_TEASES.length)](title),
					components: ratingMenu(pickId, ownerId),
				});
			}
		}
	}
	catch (error) {
		const text = explain(error);
		if (!text) throw error;
		await interaction.followUp({ content: text, flags: MessageFlags.Ephemeral });
	}
}

const api = { GENRES, DECADES, FORMATS, LENGTHS, recommend, replyWithPick, rememberMessage, explain, handleAnimePickInteraction };
module.exports = api;
export type Api = typeof api;
