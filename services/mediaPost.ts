import type { DownloadedMedia, Json, LogContext, MediaResult, MediaStage, ParseEntry } from './types.ts';
const { MessageFlags }: typeof import('discord.js') = require('discord.js');
const { downloadMedia, findSupportedSite, extractMediaUrls, isOnlyMediaUrls }: import('./media.ts').Api = require('./media.ts');
const { postMediaBatch }: import('./mediaProgress.ts').Api = require('./mediaProgress.ts');
const { reportParse, withLogSite }: import('./adminApi.ts').Api = require('./adminApi.ts');
const { setBusyProbe }: import('./sites/chain.ts').Api = require('./sites/chain.ts');
const { waitUntil }: import('./lifecycle.ts').Api = require('./lifecycle.ts');
const { getFeature }: import('./botReport.ts').Api = require('./botReport.ts');

const MAX_CONCURRENT_DOWNLOADS = 2;
const DEFAULT_UPLOAD_LIMIT_MB = 10;
const INITIAL_STATUS = '🔍 收到链接，解析中…';
const STAGE_TEXT: Record<MediaStage, string> = {
	downloading: '⬇️ 下载中…',
	compressing: '🗜️ 影片超过上传上限，压缩中…',
	retrying: '🔁 换个方式再试…',
};

let activeDownloads = 0;
// Tells the retry logic (chain.ts) when both download slots are taken, so a failing link doesn't
// keep a slot busy with extra attempts while other links are waiting.
setBusyProbe(() => activeDownloads >= MAX_CONCURRENT_DOWNLOADS);

// Links being worked on -> how to tell the chat that the bot restarts before it is done.
const activePosts = new Set<() => Promise<unknown>>();

// At shutdown: gives running posts a moment, then replaces the status of the others, which would otherwise
// say "downloading" forever.
async function finishActivePosts(timeoutMs?: number) {
	if (await waitUntil(() => activePosts.size === 0, timeoutMs)) return;
	await Promise.all([...activePosts].map((interrupt) => interrupt()));
}

function isMediaQueueFull() {
	return activeDownloads >= MAX_CONCURRENT_DOWNLOADS;
}

// Bot upload limit follows the server boost tier; DMs and unboosted servers allow 10 MB.
function getGuildUploadLimitBytes(guild: import('discord.js').Guild | null) {
	const limitMb = ({ 2: 50, 3: 100 } as Record<number, number>)[guild?.premiumTier as number] ?? DEFAULT_UPLOAD_LIMIT_MB;
	return Math.floor(limitMb * 1000 * 1000 * 0.98);
}

type MediaInteraction = import('discord.js').ChatInputCommandInteraction | import('discord.js').MessageContextMenuCommandInteraction;

// Interactions report the exact limit for wherever they were used (servers, DMs, group DMs).
function getInteractionUploadLimitBytes(interaction: MediaInteraction) {
	const limit = interaction.attachmentSizeLimit ?? DEFAULT_UPLOAD_LIMIT_MB * 1000 * 1000;
	return Math.floor(limit * 0.98);
}

const MESSAGE_LIMIT = 2000;
const MAX_TEXT_LENGTH = 1500;

function truncate(value: string, limit: number) {
	if (limit <= 0) return '';
	if (value.length <= limit) return value;
	return value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

// The original link message may get deleted, so the caption carries the link (and sharer if given).
// The first line of everything the bot posts about a link, result or not: the link itself (in <> so Discord
// shows no preview), after who shared it. A failure answering /x is the only place that link is visible (there
// is no message from the person), and "report a bot problem" reads it back from this line (botReport.ts).
// That line can mention who shared the link; no answer about a link should notify them.
const NO_MENTIONS = { parse: [] };
// Media posts carry uploaded files alongside the source link and post text (which can contain t.co,
// expanded URLs, or Markdown links). Suppressing Discord embeds at the message flag level prevents
// duplicate URL preview cards across all sites without rewriting post text or touching attachments.
const SUPPRESS_EMBEDS = MessageFlags.SuppressEmbeds;

function linkLine(url: string, sharerId?: string | null) {
	return `-# ${sharerId ? `<@${sharerId}> 分享 · ` : ''}<${url}>`;
}

function withSource(link: string, detail: string) {
	const body = truncate(detail, MESSAGE_LIMIT - link.length - 1);
	return body ? `${link}\n${body}` : link;
}

function formatCaption(media: Pick<MediaResult, 'author' | 'text' | 'compressed' | 'note'>, url: string, sharerId?: string | null) {
	const link = linkLine(url, sharerId);
	const footer = [
		media.compressed ? '-# 原片超过上传上限，已压缩' : null,
		media.note ? `-# ${media.note}` : null,
	].filter(Boolean).join('\n');
	const available = MESSAGE_LIMIT - link.length - (footer ? footer.length + 1 : 0);
	const author = media.author ? truncate(media.author, available - 5) : '';
	const title = author ? `**${author}**` : '';
	const text = truncate(media.text, Math.min(MAX_TEXT_LENGTH, available - (title ? title.length + 1 : 0) - 1));
	return withSource(link, [title, text, footer].filter(Boolean).join('\n'));
}

// Who asked for a parse, for the admin's parse log.
// { source: 'auto' | 'command', group_external_id, user_external_id, user_name }
function parseLogContext(
	source: LogContext['source'],
	guildId: string | null,
	user: import('discord.js').User,
	member?: Json,
): LogContext {
	return {
		source,
		group_external_id: guildId ?? null,
		user_external_id: user.id,
		user_name: member?.displayName ?? user.displayName,
	};
}

// Logs a link that was skipped because too many downloads were already running.
function reportBusy(url: string, logContext: LogContext) {
	reportParse({ platform: 'discord', ...logContext, url, site: findSupportedSite(url)?.name, result: 'busy' });
}

type Payload = import('discord.js').MessageEditOptions;

interface PostOptions {
	url: string;
	maxBytes: number;
	sharerId?: string | null;
	update(payload: string | Payload): Promise<import('discord.js').Message>;
	logContext: LogContext;
}

// Drives a status message (already showing INITIAL_STATUS) through the download stages,
// then replaces it with the post/video. `update(payload)` edits that status message.
// Returns true once the result has been posted.
function postMedia(options: PostOptions) {
	const site = findSupportedSite(options.url)?.name;
	return withLogSite(site, () => postMediaInSiteScope(options, site));
}

async function postMediaInSiteScope({ url, maxBytes, sharerId, update, logContext }: PostOptions, site?: string) {
	// Serialize edits so a slow edit can't land after a newer one.
	let pendingEdit: Promise<import('discord.js').Message | void> = Promise.resolve();
	const setStatus = (content: string | Payload) => {
		pendingEdit = pendingEdit
			.then(() => update(content))
			.catch((error) => console.warn('Media status edit failed:', error.message));
		return pendingEdit;
	};

	// A truncated source link would be unusable after auto-parse deletes the original.
	const link = linkLine(url, sharerId);
	if (link.length > MESSAGE_LIMIT) {
		await setStatus('链接太长，无法完整显示，请改用短链接。');
		return false;
	}
	if (isMediaQueueFull()) {
		reportBusy(url, logContext);
		await setStatus({
			content: withSource(link, '⏳ 目前处理中的链接太多，请稍后再试'),
			allowedMentions: NO_MENTIONS,
			flags: SUPPRESS_EMBEDS,
		});
		return false;
	}

	const startedAt = Date.now();
	const logResult = (result: ParseEntry['result'], extra: Partial<ParseEntry>) =>
		reportParse({
			platform: 'discord',
			...logContext,
			url,
			site,
			result,
			duration_ms: Date.now() - startedAt,
			...extra,
		});

	let interrupted = false;
	let postingFailure = false;
	const interrupt = () => {
		if (postingFailure) return pendingEdit;
		interrupted = true;
		activePosts.delete(interrupt);
		logResult('failed', { error_message: 'interrupted: the bot restarted' });
		return setStatus({
			content: withSource(link, '🔄 bot 重新启动，这条没处理完，请稍后再贴一次'),
			allowedMentions: NO_MENTIONS,
			flags: SUPPRESS_EMBEDS,
		});
	};
	activePosts.add(interrupt);
	activeDownloads += 1;
	let media: DownloadedMedia | undefined;
	try {
		media = await downloadMedia(url, maxBytes, (stage: MediaStage) => interrupted ? undefined : setStatus(STAGE_TEXT[stage]));
		if (interrupted) return false;
		await setStatus('⬆️ 上传中…');
		if (interrupted) return false;
		media.log.info('uploading to Discord');
		const sent = await update({
			content: formatCaption(media, url, sharerId),
			files: media.files.map((file) => ({ attachment: file.path, name: file.name })),
			allowedMentions: NO_MENTIONS,
			flags: SUPPRESS_EMBEDS,
		});
		if (interrupted) return false;
		media.log.info('posted to Discord');
		logResult('success', { file_count: media.files.length, compressed: Boolean(media.compressed) });
		getFeature().recordResult({ message: sent, logContext, url, site, outcome: 'success', media });
		return true;
	}
	catch (error) {
		if (interrupted) return false;
		postingFailure = true;
		// Download failures are already logged by downloadMedia; only the upload is left.
		if (media) media.log.warn(`upload to Discord failed: ${error.message}`);
		// EmptyFileError is tagged so empty downloads can be counted and alerted on separately.
		logResult('failed', {
			error_message: error.code === 'EMPTY_FILE' ? `empty_file: ${error.detail ?? error.message}` : error.message,
		});
		const linkOnly = site === 'YouTube' && ['VIDEO_TOO_BLURRY', 'VIDEO_TOO_LONG'].includes(error.code);
		const failureText = linkOnly ? link : withSource(link, error.userMessage ? `⚠️ ${error.userMessage}` : '❌ 解析失败了 😢');
		const feature = getFeature();
		const components = linkOnly ? [] : feature.failureComponents();
		const failed = await setStatus({
			content: failureText,
			allowedMentions: NO_MENTIONS,
			flags: SUPPRESS_EMBEDS,
			...(components.length ? { components } : {}),
		});
		feature.recordResult({ message: failed, logContext, url, site, outcome: 'failed', error });
		return false;
	}
	finally {
		activeDownloads -= 1;
		activePosts.delete(interrupt);
		await media?.cleanup();
	}
}

// Used by /x and the「解析链接」context menu. The first URL answers the interaction itself and
// later ones get follow-ups; each response is edited in place through the interaction webhook,
// which also works in DMs/group DMs the bot isn't part of (user-installed app).
async function postMediaForInteraction(interaction: MediaInteraction, urls: string[]) {
	const maxBytes = getInteractionUploadLimitBytes(interaction);
	const logContext = parseLogContext('command', interaction.guildId, interaction.user, interaction.member);
	const post = async (url: string, index: number) => {
		let status: import('discord.js').MessageResolvable = '@original';
		if (index === 0) {
			await interaction.reply({ content: INITIAL_STATUS, flags: SUPPRESS_EMBEDS });
		}
		else {
			status = await interaction.followUp({ content: INITIAL_STATUS, flags: SUPPRESS_EMBEDS });
		}
		return postMedia({
			url,
			maxBytes,
			logContext,
			update: (payload: string | Payload) =>
				interaction.editReply({
					...(typeof payload === 'string' ? { content: payload } : payload),
					message: status,
				}),
		});
	};
	const alreadyProcessing = () => interaction.reply({
		content: '⏳ 这条链接已在处理中，请稍候。',
		flags: MessageFlags.Ephemeral,
	});
	return postMediaBatch(interaction.channelId, (interaction as import('discord.js').MessageContextMenuCommandInteraction).targetMessage, urls, post, alreadyProcessing);
}

// Used by auto-parse in subscribed channels: replies with INITIAL_STATUS (embeds already suppressed)
// and edits the reply in place with the parsed media.
async function replyWithMedia(message: import('discord.js').Message, url: string, logContext: LogContext) {
	try {
		const status = await message.reply({
			content: INITIAL_STATUS,
			allowedMentions: { repliedUser: false },
			flags: SUPPRESS_EMBEDS,
		});
		return await postMedia({
			url,
			maxBytes: getGuildUploadLimitBytes(message.guild),
			sharerId: message.guild ? message.author.id : null,
			logContext,
			update: (payload: string | Payload) => status.edit(payload),
		});
	}
	catch (error) {
		console.warn(`Media status reply failed for ${url}:`, error.message);
		return false;
	}
}

function postMediaForMessage(message: import('discord.js').Message, urls: string | string[], logContext: LogContext) {
	return postMediaBatch(message.channelId, message, Array.isArray(urls) ? urls : [urls], (url) =>
		replyWithMedia(message, url, logContext),
	);
}

async function autoParseMessage(message: import('discord.js').Message) {
	const { content, editedTimestamp } = message;
	const allUrls = extractMediaUrls(content);
	const urls = allUrls.slice(0, 3);
	if (!urls.length) return;
	const logContext = parseLogContext('auto', message.guildId, message.author, message.member);
	// Stay silent when busy rather than answering every link with a "try later".
	if (isMediaQueueFull()) {
		for (const url of urls) reportBusy(url, logContext);
		return;
	}

	const allPosted = await postMediaForMessage(message, urls, logContext);
	// Only delete when every link was posted and the message had nothing else in it.
	const handledAll = allPosted && urls.length === allUrls.length;
	if (!handledAll || !message.deletable || !isOnlyMediaUrls(content)) return;

	// An evicted message stops receiving edits while the download is in progress.
	const messages = message.channel?.messages;
	if (!messages) return;
	const current = messages.cache.get(message.id) === message
		? message
		: await messages.fetch({ message: message.id, force: true, cache: false }).catch(() => null);
	if (!current?.deletable || current.content !== content || current.editedTimestamp !== editedTimestamp) return;
	await current.delete().catch((error: Json) => console.warn('Failed to delete media link message:', error.message));
}

const api = {
	autoParseMessage,
	finishActivePosts,
	INITIAL_STATUS,
	postMedia,
	postMediaForInteraction,
	postMediaForMessage,
	// For tests.
	formatCaption,
};
module.exports = api;
export type Api = typeof api;
