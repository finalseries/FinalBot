const { AsyncLocalStorage }: typeof import('node:async_hooks') = require('node:async_hooks');

// The time budget of one link. chain.ts runs every rung inside runWithSignal(), and the slow steps
// (LinkHub requests, yt-dlp, ffprobe, ffmpeg) read the signal through currentSignal() /
// timeoutSignal(), so a spent budget really stops them without threading a parameter through every
// site fetcher. Steps that never look at it (the link-preview fetches of Facebook and Instagram,
// X's and Threads' own requests) keep their own timeouts and end the rung on their own.
const storage = new AsyncLocalStorage<AbortSignal>();

class DeadlineError extends Error {
	declare code: string;

	constructor(rungName: string) {
		super(`time budget spent while running ${rungName}`);
		this.name = 'DeadlineError';
		this.code = 'MEDIA_TIMEOUT';
	}
}

function runWithSignal<T>(signal: AbortSignal, fn: () => T): T {
	return storage.run(signal, fn);
}

function currentSignal() {
	return storage.getStore() ?? null;
}

// An operation's own timeout, also cut short when the rung's budget is spent.
function timeoutSignal(ms: number) {
	const own = AbortSignal.timeout(ms);
	const rung = currentSignal();
	return rung ? AbortSignal.any([own, rung]) : own;
}

const api = {
	DeadlineError,
	runWithSignal,
	currentSignal,
	timeoutSignal,
};
module.exports = api;
export type Api = typeof api;
