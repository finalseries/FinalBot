const { normalizeUrlKey } = require('./sites/chain');

const PROGRESS_DELAY_MS = 5000;
const inFlight = new Set();
const progressByMessage = new Map();

// A slash command has no source message. User-installed apps can also get a raw
// context-menu target without a cached channel or permission to add reactions.
function showProgress(message) {
	if (!message?.react) return;
	// Auto-parse and a menu action can overlap on different links of one message.
	const key = message.id ?? message;
	let progress = progressByMessage.get(key);
	if (!progress) {
		progress = { count: 0 };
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

function mediaKey(channelId, url) {
	// The retry key drops tracking fields, but Facebook photo links also need fbid.
	const photoId = URL.parse(url)?.searchParams.get('fbid');
	return JSON.stringify([channelId, normalizeUrlKey(url), photoId]);
}

// Claim the entire message before the first Discord request. Later links wait
// their turn here, so a repost must not start them while the first one uploads.
async function postMediaBatch(channelId, message, urls, post, onDuplicate) {
	const pending = new Map();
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

module.exports = { postMediaBatch };
