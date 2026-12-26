const CACHE_LIMIT = 1000;

// Remembers answers for a while; whoever asks for the same thing meanwhile shares the one request.
function createCache<T>(lifetimeMs: number) {
	const entries = new Map<string, { at: number; value: Promise<T> }>();
	return (key: string, load: () => Promise<T>): Promise<T> => {
		const found = entries.get(key);
		if (found && Date.now() - found.at < lifetimeMs) return found.value;
		const value = load();
		// Reinsert expired keys at the end so the first key is always the oldest.
		if (found) entries.delete(key);
		if (entries.size >= CACHE_LIMIT) entries.delete(entries.keys().next().value!);
		const entry = { at: Date.now(), value };
		entries.set(key, entry);
		value.catch(() => {
			if (entries.get(key) === entry) entries.delete(key);
		});
		return value;
	};
}

const api = { createCache };
module.exports = api;
export type Api = typeof api;
