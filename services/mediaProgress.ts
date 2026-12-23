const { normalizeUrlKey }: import('./sites/chain.ts').Api = require('./sites/chain.ts');

const PROGRESS_DELAY_MS = 5000;
const inFlight = new Set<string>();
// The hourglass on one message, shared by every batch working on it.
interface Progress {
	count: number;
	timer?: NodeJS.Timeout;
	reaction?: Promise<import('discord.js').MessageReaction | null>;
}

const progressByMessage = new Map<unknown, Progress>();

// A slash command has no source message. User-installed apps can also get a raw
// context-menu target without a cached channel or permission to add reactions.
function showProgress(message?: import('discord.js').Message | null) {
	if (!message?.react) return;
	// Auto-parse and a menu action can overlap on different links of one message.
	const key = message.id ?? message;
	const existing = progressByMessage.get(key);
	const progress = existing ?? { count: 0 };
	if (!existing) {
		progressByMessage.set(key, progress);
		progress.timer = setTimeout(() => {
			progress.reaction = message.react('⏳').catch(() => null);
		}, PROGRESS_DELAY_MS);
	}
	progress.count++;

	return () => {
		if (--progress.count) return;
		progressByMessage.delete(key);
		clearTimeout(progress.timer);
		// The upload may finish before Discord acknowledges the reaction. Remove
		// only our own reaction once it arrives, without delaying the result.
		progress.reaction?.then((added) => added?.users.remove()).catch(() => null);
	};
}

function mediaKey(channelId: string | null, url: string) {
	// The retry key drops tracking fields, but Facebook photo links also need fbid.
	const photoId = URL.parse(url)?.searchParams.get('fbid');
	return JSON.stringify([channelId, normalizeUrlKey(url), photoId]);
}

// Claim the entire message before the first Discord request. Later links wait
// their turn here, so a repost must not start them while the first one uploads.
async function postMediaBatch(
	channelId: string | null,
	message: import('discord.js').Message | null | undefined,
	urls: string[],
	post: (url: string, index: number) => Promise<boolean>,
	onDuplicate?: () => unknown,
) {
	const pending = new Map<string, string>();
	for (const url of urls) {
		const key = mediaKey(channelId, url);
		if (inFlight.has(key)) continue;
		inFlight.add(key);
		pending.set(key, url);
	}
	if (!pending.size) {
		await onDuplicate?.();
		return false;
	}

	const stopProgress = showProgress(message);
	// A skipped link must never count as posted when deciding to delete the original.
	let allPosted = pending.size === urls.length;
	let index = 0;
	try {
		for (const [key, url] of pending) {
			const posted = await post(url, index++);
			inFlight.delete(key);
			pending.delete(key);
			allPosted &&= posted;
		}
		return allPosted;
	}
	finally {
		// A failed interaction reply can abort the batch. Never release a key
		// already returned to another request while this batch was still running.
		for (const key of pending.keys()) inFlight.delete(key);
		stopProgress?.();
	}
}

const api = { postMediaBatch };
module.exports = api;
export type Api = typeof api;
