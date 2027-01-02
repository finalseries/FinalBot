import { useSyncExternalStore } from 'react';

// Room for two columns beside the sidebar; the same width as Tailwind's lg.
const WIDE = '(min-width: 64rem)';

export function useIsWide() {
	return useSyncExternalStore((changed) => {
		const query = window.matchMedia(WIDE);
		query.addEventListener('change', changed);
		return () => query.removeEventListener('change', changed);
	}, () => window.matchMedia(WIDE).matches);
}
