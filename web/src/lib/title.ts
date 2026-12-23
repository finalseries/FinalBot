import { useEffect } from 'react';

// The name of the browser tab, most specific first.
export function useTitle(...parts: string[]) {
	const title = [...parts, 'FinalBot 统计'].filter(Boolean).join(' · ');
	useEffect(() => {
		document.title = title;
	}, [title]);
}
