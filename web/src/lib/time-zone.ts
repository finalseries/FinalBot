import { useMe } from '@/lib/api';

function createClock(timeZone?: string) {
	// 2027-01-02, what a date field and the server understand.
	const date = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
	const format = (options: Intl.DateTimeFormatOptions) => {
		const formatter = new Intl.DateTimeFormat('zh-Hans', { timeZone, ...options });
		return (at: number) => formatter.format(at);
	};
	return {
		date: (at: number) => date.format(at),
		day: format({ month: 'long', day: 'numeric', weekday: 'short' }),
		fullDay: format({ year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }),
		time: format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
		exact: format({ year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
		moment: format({ year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
	};
}

// Making these is slow, and every line of the log needs one.
const clocks = new Map<string | undefined, ReturnType<typeof createClock>>();

// The log shows when something happened in the bot's own time zone, like the statistics.
export function useClock() {
	const timeZone = useMe().data?.timeZone ?? undefined;
	let clock = clocks.get(timeZone);
	if (!clock) clocks.set(timeZone, clock = createClock(timeZone));
	return clock;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['year', 365 * 86400], ['month', 30 * 86400], ['day', 86400], ['hour', 3600], ['minute', 60]];
const relative = new Intl.RelativeTimeFormat('zh-Hans');

export function formatAgo(at: number) {
	const seconds = (at - Date.now()) / 1000;
	const [unit, size] = UNITS.find(([, length]) => Math.abs(seconds) >= length) ?? ['second', 1];
	return relative.format(Math.round(seconds / size), unit);
}
