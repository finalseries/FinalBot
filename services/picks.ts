import type { Json } from './types.ts';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder, StringSelectMenuOptionBuilder }: typeof import('discord.js') = require('discord.js');
const admin: import('./adminApi.ts').Api = require('./adminApi.ts');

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
	cardMessage: (card: Json, filters: Filters, ownerId: string) => import('discord.js').InteractionEditReplyOptions,
	explain: (error: Json) => string | null,
) {
	const prefix = kind === 'movie' ? 'pick' : 'apick';
	const base = kind === 'movie' ? '/picks' : '/anime-picks';
	const path = (userId: string) => `${base}/${part(userId)}`;
	const saved = new Map<string, { card: Json; filters: Filters }>();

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
			const fresh = (listed?.picks ?? []).find((p: Json) => !p.action && p.card && p.shownAt && Date.parse(`${p.shownAt}Z`) >= started - 60000);
			if (!fresh) throw error;
			console.warn(`[${kind}] Recovered pick for ${userId} after timeout.`);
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
		console.info(`[${kind}] ${next ? 'Next pick' : 'Pick'} for ${userId}: ${card.mode} → ${card.title} (${id}), ${card.remainingToday} left today`);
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
			if (!text) console.warn(`[${kind}] Recommend failed:`, error.message);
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
			rememberMessage(next.pickId, interaction.message);
			logPick(ownerId, next, true);
			await interaction.editReply(cardMessage(next, filters, ownerId));
			if (note) await interaction.webhook.deleteMessage(note.id).catch(ignore);
		}
		catch (error) {
			const text = explain(error);
			if (!text) throw error;
			await show(text);
		}
	}

	return { saved, recommend, replyWithPick, rememberMessage, markWant, markWatched, unrate, ratingMenu, nextPick };
}

const api = { createPicks, canPickAgain, quotaLine, errorKind };
module.exports = api;
export type Api = typeof api;
