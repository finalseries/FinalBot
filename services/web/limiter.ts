const MINUTE_MS = 60 * 1000;

// Counts per caller, starting over every minute. Answers the seconds until the next try, or 0.
function createLimiter(now: () => number = Date.now) {
	let minute = 0;
	const used = new Map<string, number>();
	return (who: string, limit: number) => {
		const current = Math.floor(now() / MINUTE_MS);
		if (current !== minute) {
			minute = current;
			used.clear();
		}
		const count = (used.get(who) ?? 0) + 1;
		used.set(who, count);
		return count > limit ? Math.ceil(((minute + 1) * MINUTE_MS - now()) / 1000) : 0;
	};
}

const api = { createLimiter };
module.exports = api;
export type Api = typeof api;
