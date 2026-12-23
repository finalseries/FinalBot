import { useSearchParams } from 'react-router';

export const RANGES = [7, 14, 30, 90];
const DEFAULT = 14;

// The range is part of the address, so a link shows the same thing to whoever opens it.
export function useDays() {
	const [params, setParams] = useSearchParams();
	const asked = Number(params.get('days'));
	const days = RANGES.includes(asked) ? asked : DEFAULT;
	const setDays = (next: number) => setParams((previous) => {
		if (next === DEFAULT) previous.delete('days');
		else previous.set('days', String(next));
		return previous;
	}, { replace: true });
	return { days, setDays };
}
