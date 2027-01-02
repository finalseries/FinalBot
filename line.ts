import type { DownloadedMedia, Json, ParseEntry } from './services/types.ts';
require('./services/env.ts');
const { createLogger, installLogFormat }: import('./services/logger.ts').Api = require('./services/logger.ts');
installLogFormat();
// LINE bot: parses supported links posted in groups / 1:1 chats with the bot and replies
// with the video or post. Runs as its own process, sharing services/media.ts with Discord.
// Express ships no types, and one small server does not justify another package.
const express: Json = require('express');
const { middleware, messagingApi, HTTPFetchError }: typeof import('@line/bot-sdk') = require('@line/bot-sdk');
const { extractMediaUrls, downloadMedia, findSupportedSite }: import('./services/media.ts').Api = require('./services/media.ts');
const { setBusyProbe }: import('./services/sites/chain.ts').Api = require('./services/sites/chain.ts');
const { attachmentNote }: import('./services/sites/download.ts').Api = require('./services/sites/download.ts');
const { PUBLIC_MEDIA_DIR, publishFiles, startMediaCleanup }: import('./services/publicMedia.ts').Api = require('./services/publicMedia.ts');
const {
	adminApiEnabled,
	reportJoin,
	reportLeave,
	reportActivity,
	reportParse,
	withLogSite,
	installConsoleCapture,
}: import('./services/adminApi.ts').Api = require('./services/adminApi.ts');

const { installProcessHandlers, onShutdown, waitUntil }: import('./services/lifecycle.ts').Api = require('./services/lifecycle.ts');

const log = createLogger('line');

installConsoleCapture('line');
installProcessHandlers();

const channelSecret = process.env.LINE_CHANNEL_SECRET;
const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
// Public HTTPS origin LINE uses to fetch media, e.g. https://line.example.com
const publicUrl = (process.env.LINE_PUBLIC_URL ?? '').replace(/\/+$/, '');
const port = Number(process.env.LINE_PORT) || 8787;
// Reply tokens expire quickly; when a slow download misses it, push instead (uses message quota).
const pushFallbackEnabled = process.env.LINE_PUSH_FALLBACK !== 'false';

if (!channelSecret || !channelAccessToken || !publicUrl) {
	log.error('LINE_CHANNEL_SECRET, LINE_CHANNEL_ACCESS_TOKEN and LINE_PUBLIC_URL must be set.');
	process.exit(1);
}

// LINE limits: videos are mp4 up to 200 MB, images JPEG/PNG up to 10 MB. 50 MB keeps NAS uploads sane.
const MAX_MEDIA_BYTES = 50 * 1000 * 1000;
const MAX_URLS_PER_MESSAGE = 2;
const MAX_REPLY_MESSAGES = 5;
const MAX_CONCURRENT_JOBS = 2;
const MAX_TEXT_LENGTH = 1500;

const client = new messagingApi.MessagingApiClient({ channelAccessToken });
type LineMessage = import('@line/bot-sdk').messagingApi.Message;
type ParseResult = Pick<ParseEntry, 'url' | 'result' | 'error_message' | 'duration_ms' | 'file_count' | 'compressed'>;

let activeJobs = 0;
// Tells the retry logic (chain.ts) when both job slots are taken, so a failing link doesn't keep a
// slot busy with extra attempts while other links wait. (The Discord bot does the same in mediaPost.ts.)
setBusyProbe(() => activeJobs >= MAX_CONCURRENT_JOBS);
// LINE display names for the parse log, cached so each user costs one profile lookup.
const userNames = new Map();

function mediaUrl(urlPath: string) {
	return `${publicUrl}/media/${urlPath}`;
}

// No link in the reply: the original message stays in the chat (LINE bots can't delete it),
// and a link here would only add another preview.
function formatText(media: DownloadedMedia, attached: number) {
	const text = media.text.length > MAX_TEXT_LENGTH ? `${media.text.slice(0, MAX_TEXT_LENGTH)}…` : media.text;
	const body = [media.author, text].filter(Boolean).join('\n') || media.site;
	const note = attachmentNote(media, attached);
	return note ? `${body}\n（${note}）` : body;
}

// Downloads one link and turns it into LINE messages (author/text plus video/image).
async function buildMessagesForUrl(url: string, limit: number) {
	const media = await downloadMedia(url, MAX_MEDIA_BYTES, undefined, { allowLowQualityYouTube: true });
	try {
		const published = await publishFiles(media.files, limit - 1);
		if (media.files.length && !published.length) {
			throw Object.assign(new Error('No supported LINE attachment'), { userMessage: '档案格式或大小不符合 LINE 限制，请查看原链接' });
		}
		media.log.info(`published ${published.length} file(s) for LINE`);
		const messages: LineMessage[] = [{ type: 'text', text: formatText(media, published.length) }];
		for (const file of published) {
			messages.push({
				type: file.type,
				originalContentUrl: mediaUrl(file.urlPath),
				previewImageUrl: mediaUrl(file.previewUrlPath),
			});
		}
		return { messages, fileCount: published.length, compressed: Boolean(media.compressed) };
	}
	finally {
		await media.cleanup();
	}
}

function getChatId(source: Json) {
	return source.groupId ?? source.roomId ?? source.userId;
}

function invalidReplyToken(error: unknown) {
	if (!(error instanceof HTTPFetchError) || error.status !== 400) return false;
	try {
		return JSON.parse(error.body)?.message === 'Invalid reply token';
	}
	catch {
		return false;
	}
}

async function sendMessages(event: Json, messages: LineMessage[]) {
	try {
		await client.replyMessage({ replyToken: event.replyToken, messages });
	}
	catch (error) {
		if (!pushFallbackEnabled || !invalidReplyToken(error)) throw error;
		log.warn('LINE reply token invalid, falling back to push.');
		await client.pushMessage({ to: getChatId(event.source), messages });
	}
}

// Only groups are reported to the admin: multi-person rooms have no name or summary API.
async function loadAdminGroup(groupId: string) {
	const [summary, members] = await Promise.all([
		client.getGroupSummary(groupId),
		client.getGroupMemberCount(groupId),
	]);
	return {
		external_id: groupId,
		name: summary.groupName,
		icon_url: summary.pictureUrl,
		member_count: members.count,
	};
}

async function reportGroupEvent(event: Json) {
	if (!adminApiEnabled) return;
	const groupId = event.source.type === 'group' ? event.source.groupId : null;
	if (!groupId) return;
	if (event.type === 'join') {
		await reportJoin('line', await loadAdminGroup(groupId));
	}
	else if (event.type === 'leave') {
		await reportLeave('line', groupId);
	}
	else if (event.type === 'message') {
		await reportActivity('line', groupId, () => loadAdminGroup(groupId));
	}
}

async function loadUserName(source: Json) {
	const { userId } = source;
	if (!userId) return null;
	if (!userNames.has(userId)) {
		const profile =
			source.type === 'group'
				? client.getGroupMemberProfile(source.groupId, userId)
				: source.type === 'room'
					? client.getRoomMemberProfile(source.roomId, userId)
					: client.getProfile(userId);
		userNames.set(userId, await profile.then((p) => p.displayName).catch(() => null));
	}
	return userNames.get(userId);
}

async function reportParses(source: Json, results: ParseResult[]) {
	if (!adminApiEnabled) return;
	const userName = await loadUserName(source);
	for (const entry of results) {
		reportParse({
			platform: 'line',
			source: 'auto',
			group_external_id: source.type === 'group' ? source.groupId : null,
			user_external_id: source.userId ?? null,
			user_name: userName,
			site: findSupportedSite(entry.url)?.name,
			...entry,
		});
	}
}

async function handleEvent(event: Json) {
	reportGroupEvent(event).catch((error) => log.warn('Admin group report failed:', error.message));
	if (event.type !== 'message' || event.message.type !== 'text') return;

	const urls = extractMediaUrls(event.message.text).slice(0, MAX_URLS_PER_MESSAGE);
	if (!urls.length) return;

	if (activeJobs >= MAX_CONCURRENT_JOBS) {
		reportParses(
			event.source,
			urls.map((url) => ({ url, result: 'busy' })),
		).catch((error) => log.warn('Parse log report failed:', error.message));
		await client.replyMessage({
			replyToken: event.replyToken,
			messages: [{ type: 'text', text: '⏳ 目前处理中的链接太多，请稍后再试' }],
		});
		return;
	}

	activeJobs += 1;
	const results: ParseResult[] = [];
	try {
		// LINE can't edit messages, so the only progress hint is the loading animation (1:1 chats only).
		if (event.source.type === 'user') {
			await client
				.showLoadingAnimation({ chatId: event.source.userId, loadingSeconds: 60 })
				.catch((error) => log.warn('LINE loading animation failed:', error.message));
		}

		const messages: LineMessage[] = [];
		for (const url of urls) {
			const startedAt = Date.now();
			const site = findSupportedSite(url)?.name;
			try {
				// Leave room for a caption and a file for each remaining link.
				const remaining = urls.length - results.length - 1;
				const limit = MAX_REPLY_MESSAGES - messages.length - 2 * remaining;
				const built = await withLogSite(site, () => buildMessagesForUrl(url, limit));
				messages.push(...built.messages);
				results.push({
					url,
					result: 'success',
					duration_ms: Date.now() - startedAt,
					file_count: built.fileCount,
					compressed: built.compressed,
				});
			}
			catch (error) {
				withLogSite(site, () => log.warn(`LINE media fetch failed for ${url}:`, error.message));
				messages.push({ type: 'text', text: error.userMessage ? `⚠️ ${error.userMessage}` : '❌ 解析失败了 😢' });
				results.push({ url, result: 'failed', duration_ms: Date.now() - startedAt, error_message: error.message });
			}
		}
		// A single reply carries at most 5 messages.
		try {
			await sendMessages(event, messages);
			log.info(`LINE replied to ${event.source.type} with ${messages.length} message(s)`);
		}
		catch (error) {
			// Nothing reached the chat, so even the links that downloaded count as failed.
			for (const entry of results) {
				if (entry.result === 'success') Object.assign(entry, { result: 'failed', error_message: `回复失败: ${error.message}` });
			}
			throw error;
		}
	}
	finally {
		activeJobs -= 1;
		reportParses(event.source, results).catch((error) => log.warn('Parse log report failed:', error.message));
	}
}

const app = express();

app.get('/', (_req: Json, res: Json) => res.send('ok'));

// Signature-checked webhook. Respond right away and work in the background, since LINE
// expects a fast 200 and downloads can take a while.
app.post('/webhook', middleware({ channelSecret }), (req: Json, res: Json) => {
	res.sendStatus(200);
	for (const event of req.body.events ?? []) {
		handleEvent(event).catch((error) => log.error('LINE event handling failed:', error.message));
	}
});

app.use('/media', express.static(PUBLIC_MEDIA_DIR, { index: false, dotfiles: 'deny', fallthrough: false }));

// Signature failures and bad requests from the middleware land here.
app.use((error: Json, req: Json, res: Json, next: Json) => {
	if (res.headersSent) return next(error);
	log.warn(`Rejected ${req.method} ${req.path}:`, error.message);
	res.status(error.status ?? 400).send('bad request');
});

startMediaCleanup();
// Express 5 hands listen errors (e.g. EADDRINUSE, or EACCES on Windows-reserved ports) to the callback.
const server = app.listen(port, (error: Json) => {
	if (error) {
		log.error(`LINE bot could not listen on :${port}:`, error.code ?? error.message);
		process.exit(1);
	}
	log.info(`LINE bot listening on :${port} (public URL ${publicUrl}, push fallback ${pushFallbackEnabled ? 'on' : 'off'})`);
});
// Media already published stays reachable until the running replies are out.
onShutdown('drain', () => waitUntil(() => activeJobs === 0));
onShutdown('disconnect', () => server.close());
