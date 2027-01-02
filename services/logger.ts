const util: typeof import('node:util') = require('node:util');

// What the bots and the website print: [module] in front of every line, and once installLogFormat() ran (the
// first thing an entry point does), the time and the level too:
//   2027-01-02 21:04:05 WARN  [voice] Could not open a room: Missing Permissions
// LOG_LEVEL leaves out what is less important. Link parsing has its own lines, one job each: mediaLog.ts.

const LEVELS = ['debug', 'info', 'warn', 'error'] as const;
type Level = (typeof LEVELS)[number];
const METHODS = { debug: 'debug', log: 'info', info: 'info', warn: 'warn', error: 'error' } as const satisfies Record<string, Level>;
type Method = keyof typeof METHODS;
type Logger = Pick<Console, Level>;

// Looks console up on every call: installLogFormat() and the admin's copy (adminApi.ts) replace its methods.
function createLogger(name: string): Logger {
	const print = (method: Method) => (...args: unknown[]) => console[method](`[${name}]`, ...args);
	return { debug: print('debug'), info: print('log'), warn: print('warn'), error: print('error') };
}

// Changes console itself, so that what packages print looks the same.
function installLogFormat({ env = process.env, target = console, now = () => new Date() }: {
	env?: NodeJS.ProcessEnv;
	target?: Pick<Console, Method>;
	now?: () => Date;
} = {}) {
	const wanted = env.LOG_LEVEL?.trim().toLowerCase() || 'info';
	const isKnown = (LEVELS as readonly string[]).includes(wanted);
	const lowest = isKnown ? LEVELS.indexOf(wanted as Level) : LEVELS.indexOf('info');
	// Loaded here because time.ts logs too.
	const { pickTimezone }: import('./stats/time.ts').Api = require('./stats/time.ts');
	// Swedish writes a time as 2027-01-02 21:04:05.
	const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: pickTimezone(env.TIMEZONE), dateStyle: 'short', timeStyle: 'medium' });

	for (const [method, level] of Object.entries(METHODS) as [Method, Level][]) {
		const original = target[method].bind(target);
		target[method] = (...args: unknown[]) => {
			if (LEVELS.indexOf(level) < lowest) return;
			original(`${clock.format(now())} ${level.toUpperCase().padEnd(5)} ${util.format(...args)}`);
		};
	}
	if (!isKnown) target.warn(`[setup] LOG_LEVEL "${wanted}" is unknown, using info. It can be ${LEVELS.join(', ')}.`);
}

const api = { createLogger, installLogFormat };
module.exports = api;
export type Api = typeof api;
