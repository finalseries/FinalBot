import type { Json } from './types.ts';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder, StringSelectMenuOptionBuilder }: typeof import('discord.js') = require('discord.js');
const admin: import('./adminApi.ts').Api = require('./adminApi.ts');
const { createLogger }: import('./logger.ts').Api = require('./logger.ts');

type Filters = Record<string, Json>;
type PickId = string | number;
type Show = (text: string) => Promise<unknown>;

const part = (value: string | number) => encodeURIComponent(value);

const PROGRESS_INTERVAL_MS = 2500;
const PICK_TIMEOUT_MS = 300000;
const ignore = () => undefined;

// The day's picks left, then the bonus picks (10 to start, never reset; the owner adds more with /owner bonus).
function quotaLine(card: Json) {
	const daily = card.remainingToday ?? 0;
	const bonus = card.bonusLeft ?? 0;
	if (daily > 0) return `今天还能换 ${daily} 次${bonus > 0 ? `，另有 ${bonus} 次奖励次数` : ''}`;
	if (bonus > 0) return `今天的次数用完了，接下来用奖励次数（还有 ${bonus} 次）`;
	return '今天的额度用完了';
}

const canPickAgain = (card: Json) => (card.remainingToday ?? 0) > 0 || (card.bonusLeft ?? 0) > 0;

function errorKind(error: Json) {
	const match = /HTTP (\d+)(?::\s*(\w+))?/.exec(error?.message ?? '');
	return match ? { status: Number(match[1]), code: match[2] } : null;
}

function isTimeout(error: Json) {
	return error?.name === 'TimeoutError' || /timeout|aborted/i.test(error?.message ?? '');
}

function createPicks(
	kind: 'movie' | 'anime',
	stages: Record<string, string>,
	cardMessage: (card: Json, filters: Filters, ownerId: string, chosen?: string | null) => import('discord.js').InteractionEditReplyOptions,
	explain: (error: Json) => string | null,
	unrated: ((title: string) => string)[],
) {
	const log = createLogger(kind);
	const prefix = kind === 'movie' ? 'pick' : 'apick';
	const base = kind === 'movie' ? '/picks' : '/anime-picks';
	const path = (userId: string) => `${base}/${part(userId)}`;
	const saved = new Map<string, { card: Json; filters: Filters; latestRedraw?: symbol; editing?: Promise<void> }>();

	function remember(card: Json, filters: Filters) {
		saved.set(String(card.pickId), { card, filters });
		if (saved.size > 500) saved.delete(saved.keys().next().value!);
	}

	function rememberMessage(pickId: PickId, message: import('discord.js').Message) {
		const entry = saved.get(String(pickId));
		if (entry && message?.id) entry.card.messageId = message.id;
	}

	async function requestPick(userId: string, filters: Filters, skip: PickId | null, started: number) {
		try {
			return await admin.movieRequest('POST', path(userId), { ...filters, ...(skip ? { skip } : {}) }, PICK_TIMEOUT_MS);
		}
		catch (error) {
			if (!isTimeout(error)) throw error;
			// Admin may already have saved the result while the reply was in transit.
			const listed = await admin.movieRequest('GET', path(userId), undefined, 15000).catch(() => null);
			const matches = (listed?.picks ?? []).filter((p: Json) =>
				!p.action && p.card && p.shownAt && p.pickId !== skip && !saved.has(String(p.pickId)) && Date.parse(`${p.shownAt}Z`) >= started,
			);
			if (matches.length !== 1) throw error;
			const [fresh] = matches;
			log.warn(`Recovered pick for ${userId} after timeout.`);
			return { ...fresh.card, pickId: fresh.pickId, mode: fresh.mode, modeLabel: fresh.modeLabel, reason: fresh.reason, remainingToday: listed.remainingToday, bonusLeft: listed.bonus };
		}
	}

	async function pickWithProgress(userId: string, filters: Filters, skip: PickId | null, show: Show) {
		const started = Date.now();
		let done = false;
		let lastText: string | undefined;
		let editing: Promise<unknown> | undefined;
		let timer = setTimeout(progress, PROGRESS_INTERVAL_MS);
		async function progress() {
			const state = await admin.movieRequest('GET', path(userId) + '/progress', undefined, 5000).catch(ignore);
			if (done) return;
			const elapsed = Math.round((Date.now() - started) / 1000);
			const text = `${stages[state?.stage] ?? stages.card}${elapsed >= 10 ? ` (${elapsed} 秒)` : ''}`;
			if (text !== lastText) {
				lastText = text;
				editing = show(text).catch(ignore);
				await editing;
			}
			if (!done) timer = setTimeout(progress, PROGRESS_INTERVAL_MS);
		}
		try {
			const card = await requestPick(userId, filters, skip, started);
			remember(card, filters);
			return card;
		}
		finally {
			done = true;
			clearTimeout(timer);
			// A progress edit already sent to Discord must finish before the final card.
			await editing;
		}
	}

	function markWant(userId: string, pickId: PickId) {
		return admin.movieRequest('POST', `${path(userId)}/${part(pickId)}/watchlist`, {});
	}

	function markWatched(userId: string, pickId: PickId, rating: number | null) {
		return admin.movieRequest('POST', `${path(userId)}/${part(pickId)}/watched`, rating == null ? {} : { rating });
	}

	// 删除评分: admin removes the rating (and the play 看过了 added) from Trakt and takes the refund back.
	function unrate(userId: string, pickId: PickId) {
		return admin.movieRequest('POST', `${path(userId)}/${part(pickId)}/unrate`, {});
	}

	function ratingMenu(pickId: PickId, userId: string) {
		const menu = new StringSelectMenuBuilder()
			.setCustomId(`${prefix}:rate:${pickId}:${userId}`)
			.setPlaceholder('选一个分数（1–10）')
			.addOptions(...[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => new StringSelectMenuOptionBuilder().setLabel(`${n} 分`).setValue(String(n)).setEmoji(n >= 8 ? '🌟' : n >= 6 ? '👍' : '😐')));
		return [
			new ActionRowBuilder<import('discord.js').StringSelectMenuBuilder>().addComponents(menu),
			new ActionRowBuilder<import('discord.js').ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`${prefix}:cancelrate:${pickId}:${userId}`).setLabel('取消').setEmoji('✖️').setStyle(ButtonStyle.Secondary)),
		];
	}

	function logPick(userId: string, card: Json, next: boolean) {
		const id = kind === 'movie' ? card.tmdbId : card.anilistId;
		log.info(`${next ? 'Next pick' : 'Pick'} for ${userId}: ${card.mode} → ${card.title} (${id}), ${card.remainingToday} left today`);
	}

	async function recommend(userId: string, filters: Filters, show: Show) {
		const card = await pickWithProgress(userId, filters, null, show);
		logPick(userId, card, false);
		return { payload: cardMessage(card, filters, userId), pickId: card.pickId };
	}

	async function replyWithPick(interaction: import('discord.js').ChatInputCommandInteraction, filters: Filters) {
		try {
			const { payload, pickId } = await recommend(interaction.user.id, filters, (text: string) => interaction.editReply(text));
			rememberMessage(pickId, await interaction.editReply(payload));
		}
		catch (error) {
			const text = explain(error);
			if (!text) log.warn('Recommend failed:', error.message);
			await interaction.editReply(text ?? '推荐失败了，请稍后再试。');
		}
	}

	async function nextPick(
		interaction: import('discord.js').ButtonInteraction | import('discord.js').StringSelectMenuInteraction,
		ownerId: string, filters: Filters, pickId: PickId,
	) {
		await interaction.deferUpdate();
		// The card stays; a private note shows the stages and is removed when the new card lands.
		let note = null as import('discord.js').Message | null;
		const show = async (text: string) => {
			if (note) await interaction.webhook.editMessage(note.id, { content: text });
			else note = await interaction.followUp({ content: text, flags: MessageFlags.Ephemeral });
		};
		try {
			const next = await pickWithProgress(ownerId, filters, pickId, show);
			logPick(ownerId, next, true);
			const previous = saved.get(String(pickId));
			if (previous) {
				// Wait out any rating edit already on the wire before replacing the card.
				delete previous.card.messageId;
				await previous.editing;
			}
			try {
				await interaction.editReply(cardMessage(next, filters, ownerId));
			}
			catch (error) {
				rememberMessage(pickId, interaction.message);
				throw error;
			}
			rememberMessage(next.pickId, interaction.message);
			if (note) await interaction.webhook.deleteMessage(note.id).catch(ignore);
		}
		catch (error) {
			const text = explain(error);
			if (!text) throw error;
			await show(text);
		}
	}

	// After a rating: what was written, whether the pick was given back, and the ways to change
	// one's mind. A rating the person had given earlier (result.own false) is theirs, not ours to
	// remove, and earns no refund.
	function ratedMessage(title: string, rating: number | string, pickId: PickId, userId: string, changed: boolean, result: Json = null) {
		const own = result?.own !== false;
		const written = kind === 'movie' && result?.action === 'rated' ? '已写进 Trakt。' : own ? '已标记看过并写进 Trakt。' : '已标记看过。';
		const quota = result?.refunded
			? `这次不算额度，${quotaLine(result)}。`
			: own && !changed && result?.remainingToday != null ? `${quotaLine(result)}。` : '';
		const lead = !own ? `你之前给过《${title}》${rating} 分，` : `${changed ? '改好了' : '记下了'}：《${title}》${rating} 分，`;
		const show = result?.showRating != null ? `整部作品的评分也更新为 ${result.showRating} 分（各季平均）。` : '';
		const actions = own
			? [
				new ButtonBuilder().setCustomId(`${prefix}:rerate:${pickId}:${userId}`).setLabel('修改评分').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
				new ButtonBuilder().setCustomId(`${prefix}:unrate:${pickId}:${userId}`).setLabel('删除评分').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
			]
			: [];
		return {
			content: `✅ ${lead}${written}${show}${quota}`,
			components: actions.length ? [new ActionRowBuilder<import('discord.js').ButtonBuilder>().addComponents(...actions)] : [],
		};
	}

	async function handleInteraction(interaction: import('discord.js').ButtonInteraction | import('discord.js').StringSelectMenuInteraction) {
		const [, action, pickId, ownerId] = interaction.customId.split(':');
		if (interaction.user.id !== ownerId) {
			await interaction.reply({ content: `这是别人的推荐，用 \`/${kind} recommend\` 拿一部你自己的。`, flags: MessageFlags.Ephemeral });
			return;
		}
		const entry = saved.get(pickId);
		const { card, filters = {} } = entry ?? {};
		if (action === 'next') return nextPick(interaction, ownerId, filters, pickId);
		if (action === 'rateprompt' && kind === 'movie') {
			await interaction.reply({ content: `给《${card?.title ?? '这部'}》打个分：`, components: ratingMenu(pickId, ownerId) });
			return;
		}
		if (action === 'rerate') {
			await interaction.update({ content: `换个分数给《${card?.title ?? '这部'}》：`, components: ratingMenu(pickId, ownerId) });
			return;
		}
		if (action === 'cancelrate') {
			await interaction.update({ content: '已取消，没有写入任何东西。', components: [] });
			return;
		}

		// The rating menu is a separate message. Only redraw the card if it still shows this pick.
		const redraw = async (choice: string | null, result: Json) => {
			const id = card?.messageId;
			if (!entry || !id) return;
			// A later rating change may finish while this message is still being fetched.
			const redrawId = Symbol();
			entry.latestRedraw = redrawId;
			const message = await interaction.message.channel?.messages.fetch(id);
			if (!message || card.messageId !== id || entry.latestRedraw !== redrawId) return;
			card.remainingToday = result.remainingToday ?? card.remainingToday;
			card.bonusLeft = result.bonusLeft ?? card.bonusLeft;
			entry.editing = (entry.editing ?? Promise.resolve())
				.then(() => message.edit(cardMessage(card, filters, ownerId, choice)))
				.then(ignore, ignore);
			await entry.editing;
		};

		await interaction.deferUpdate();
		try {
			if (action === 'unrate') {
				const result = await unrate(ownerId, pickId);
				const show = result.showRating != null ? `整部作品的评分现在是 ${result.showRating} 分。` : '';
				await interaction.editReply({
					content: `🗑️ 已删除《${result.title ?? '这部'}》的评分和这次的观看记录，退还的额度也收回了（${quotaLine(result)}）。${show}`,
					components: [],
				});
				await redraw(null, result).catch(ignore);
			}
			else if (action === 'rate') {
				if (!interaction.isStringSelectMenu()) return;
				const rating = Number(interaction.values[0]);
				const changed = /换个分数/.test(interaction.message.content);
				const result = await markWatched(ownerId, pickId, rating);
				const title = result.title ?? card?.title ?? '这部';
				await interaction.editReply(ratedMessage(title, rating, pickId, ownerId, changed, result));
				await redraw(card?.mode === 'backfill' ? 'rateprompt' : 'seen', result).catch(ignore);
			}
			else if (action === 'want') {
				await markWant(ownerId, pickId);
				if (card) await interaction.editReply(cardMessage(card, filters, ownerId, 'want'));
				await interaction.followUp({ content: `👍 《${card?.title ?? '这部'}》已加进你的 Trakt 想看列表。` });
			}
			else if (action === 'seen') {
				const result = await markWatched(ownerId, pickId, null);
				const title = result.title ?? card?.title ?? '这部';
				if (result.rated) {
					if (card) await interaction.editReply(cardMessage(card, filters, ownerId, 'seen'));
					await interaction.followUp(ratedMessage(title, result.rating, pickId, ownerId, false, result));
				}
				else {
					await interaction.followUp({
						content: unrated[Math.floor(Math.random() * unrated.length)](title),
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

	return { saved, recommend, replyWithPick, rememberMessage, markWatched, ratingMenu, nextPick, handleInteraction };
}

const api = { createPicks, canPickAgain, quotaLine, errorKind };
module.exports = api;
export type Api = typeof api;
