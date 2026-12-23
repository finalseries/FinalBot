// Statistics are kept per hour in UTC, as a number: hours since 1970. What day and what time of day that
// was depends on TIMEZONE, and is only worked out when reading.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DEFAULT_TIMEZONE = 'Asia/Taipei';

interface LocalHour {
	// 2026-12-24
	date: string;
	// Monday is 0.
	weekday: number;
	hour: number;
}

function pickTimezone(wanted = process.env.TIMEZONE) {
	if (!wanted) return DEFAULT_TIMEZONE;
	try {
		return new Intl.DateTimeFormat('en', { timeZone: wanted }).resolvedOptions().timeZone;
	}
	catch {
		console.warn(`[stats] TIMEZONE "${wanted}" is unknown, using ${DEFAULT_TIMEZONE}. Write it like Europe/London.`);
		return DEFAULT_TIMEZONE;
	}
}

const hourOf = (at: number) => Math.floor(at / HOUR_MS);

function createCalendar(timeZone = pickTimezone()) {
	const format = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' });
	const known = new Map<number, LocalHour>();

	function local(hour: number): LocalHour {
		let found = known.get(hour);
		if (!found) {
			const parts = Object.fromEntries(format.formatToParts(hour * HOUR_MS).map(({ type, value }) => [type, value]));
			const date = `${parts.year}-${parts.month}-${parts.day}`;
			found = { date, weekday: (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7, hour: Number(parts.hour) };
			// A little over two years.
			if (known.size > 20000) known.clear();
			known.set(hour, found);
		}
		return found;
	}

	// The last `days` days with today as the final one, and the hour the first of them starts.
	function lastDays(days: number, now: number) {
		const today = Date.parse(`${local(hourOf(now)).date}T00:00:00Z`);
		const dates = Array.from({ length: days }, (_, index) => new Date(today - (days - 1 - index) * DAY_MS).toISOString().slice(0, 10));
		// Midnight there is at most 14 hours before or 12 after midnight in UTC. (Counted, not added:
		// a day can have 23 or 25 hours.)
		let start = hourOf(Date.parse(`${dates[0]}T00:00:00Z`)) - 15;
		while (local(start).date < dates[0]) start++;
		return { dates, start };
	}

	// 台北时间, 英国时间…
	const name = new Intl.DateTimeFormat('zh-Hans', { timeZone, timeZoneName: 'longGeneric' }).formatToParts(0).find(({ type }) => type === 'timeZoneName')?.value ?? timeZone;

	return { timeZone, name, local, lastDays };
}

const api = { createCalendar, hourOf, pickTimezone, HOUR_MS };
module.exports = api;
export type Api = typeof api;
