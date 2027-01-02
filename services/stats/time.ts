const { createLogger }: import('../logger.ts').Api = require('../logger.ts');

const log = createLogger('stats');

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
		log.warn(`TIMEZONE "${wanted}" is unknown, using ${DEFAULT_TIMEZONE}. Write it like Europe/London.`);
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

	const dateAt = (midnight: number, daysAgo: number) => new Date(midnight - daysAgo * DAY_MS).toISOString().slice(0, 10);

	function firstHour(date: string) {
		// Midnight there is at most 14 hours before or 12 after midnight in UTC.
		let start = hourOf(Date.parse(date)) - 15;
		while (local(start).date < date) start++;
		return start;
	}

	function lastDays(days: number, now: number) {
		const today = Date.parse(local(hourOf(now)).date);
		const dates = Array.from({ length: days }, (_, index) => dateAt(today, days - 1 - index));
		return { dates, start: firstHour(dates[0]) };
	}

	// Compare through the same local hour, including both copies of a repeated hour.
	function previous(days: number, currentHour: number) {
		const { date, hour } = local(currentHour);
		const today = Date.parse(date);
		const last = dateAt(today, days);
		let end = firstHour(last);
		while (local(end).date === last && local(end).hour <= hour) end++;
		return { start: firstHour(dateAt(today, 2 * days - 1)), end };
	}

	// 台北时间, 英国时间…
	const name = new Intl.DateTimeFormat('zh-Hans', { timeZone, timeZoneName: 'longGeneric' }).formatToParts(0).find(({ type }) => type === 'timeZoneName')?.value ?? timeZone;

	return { timeZone, name, local, lastDays, previous };
}

// When a calendar day (2027-01-02) begins in a time zone, in milliseconds. NaN: no such day.
function startOfDay(date: string, timeZone: string, daysLater = 0) {
	const midnight = Date.parse(date) + daysLater * DAY_MS;
	if (Number.isNaN(midnight)) return NaN;
	const wanted = new Date(midnight).toISOString().slice(0, 10);
	const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
	// Midnight there is at most 14 hours before or 12 after midnight in UTC, on a quarter of an hour.
	let start = midnight - 15 * HOUR_MS;
	while (format.format(start) < wanted) start += HOUR_MS / 4;
	return start;
}

const api = { createCalendar, hourOf, pickTimezone, startOfDay, HOUR_MS };
module.exports = api;
export type Api = typeof api;
