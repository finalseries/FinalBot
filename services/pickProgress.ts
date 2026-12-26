import type { Json } from './types.ts';

const PROGRESS_INTERVAL_MS = 2500;
export type Show = (text: string) => Promise<unknown>;

async function bestEffort<T>(run: () => Promise<T>) {
	try {
		return await run();
	}
	catch {
		return null;
	}
}

async function withPickProgress(
	pending: Promise<Json>,
	started: number,
	read: () => Promise<Json>,
	stages: Record<string, string>,
	show?: Show,
) {
	if (!show) return pending;
	let stopped = false;
	let lastText = '';
	let showing: Promise<unknown> | undefined;

	const poll = async () => {
		const progress = await bestEffort(read);
		if (stopped) return;
		const elapsed = Math.round((Date.now() - started) / 1000);
		const stage = typeof progress?.stage === 'string' ? stages[progress.stage] : undefined;
		const text = `${stage ?? stages.card}${elapsed >= 10 ? ` (${elapsed} 秒)` : ''}`;
		if (text !== lastText) {
			lastText = text;
			showing = bestEffort(() => show(text));
			await showing;
		}
		if (!stopped) timer = setTimeout(poll, PROGRESS_INTERVAL_MS);
	};

	let timer = setTimeout(poll, PROGRESS_INTERVAL_MS);
	try {
		return await pending;
	}
	finally {
		stopped = true;
		clearTimeout(timer);
		// A late read can be discarded, but an in-flight edit could overwrite the final reply.
		if (showing) await showing;
	}
}

const api = { withPickProgress };
module.exports = api;
export type Api = typeof api;
