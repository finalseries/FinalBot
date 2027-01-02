// What this bot does with the settings it was given, printed at the start: somebody setting it up sees at
// once what is on, and which setting turns on the rest.

const { loadConfig }: import('./magnetRelay.ts').Api = require('./magnetRelay.ts');

interface Feature {
	name: string;
	on: boolean;
	how: string;
}

function listFeatures(env = process.env): Feature[] {
	const all = (...names: string[]) => names.every((name) => Boolean(env[name]));
	const isTrue = (name: string) => env[name] === 'true';
	return [
		{ name: 'link parsing (/x)', on: true, how: '' },
		{ name: 'voice rooms (/voice-hub)', on: true, how: '' },
		{ name: 'statistics (/stats)', on: true, how: '' },
		{ name: 'auto-parsing in channels (/auto-parse)', on: isTrue('MEDIA_AUTO_DOWNLOAD'), how: 'MEDIA_AUTO_DOWNLOAD=true and the Message Content intent' },
		{ name: 'magnet relay in DMs', on: loadConfig(env).enabled, how: 'MAGNET_WEBHOOK_URL, MAGNET_WEBHOOK_SECRET, MAGNET_USER_IDS and the Message Content intent' },
		{ name: 'statistics: joins and leaves', on: isTrue('STATS_MEMBERS_INTENT'), how: 'STATS_MEMBERS_INTENT=true and the Server Members intent' },
		{ name: 'statistics: games and status', on: isTrue('STATS_PRESENCE_INTENT'), how: 'STATS_PRESENCE_INTENT=true and the Presence intent' },
		{ name: 'server log (/logger)', on: true, how: '' },
		{ name: 'server log: text of deleted and edited messages', on: isTrue('LOGGER_CONTENT_INTENT') || isTrue('MEDIA_AUTO_DOWNLOAD') || loadConfig(env).enabled, how: 'LOGGER_CONTENT_INTENT=true and the Message Content intent' },
		{ name: 'server log: joins, leaves and renames', on: isTrue('LOGGER_MEMBERS_INTENT') || isTrue('STATS_MEMBERS_INTENT'), how: 'LOGGER_MEMBERS_INTENT=true and the Server Members intent' },
		{ name: 'link to the web page', on: all('WEB_PUBLIC_URL'), how: 'WEB_PUBLIC_URL' },
		{ name: 'Xiaohongshu links', on: all('XHS_API_URL'), how: 'XHS_API_URL' },
		{ name: 'exchange balances (/portfolio)', on: all('GUILD_ID') && ['BINANCE', 'BYBIT', 'PIONEX'].some((name) => all(`${name}_API_KEY`, `${name}_SECRET`)), how: 'the read-only API key of an exchange, and GUILD_ID' },
	];
}

function describeFeatures(env = process.env): string[] {
	const features = listFeatures(env);
	return [
		`[setup] On: ${features.filter(({ on }) => on).map(({ name }) => name).join(', ')}.`,
		...features.filter(({ on }) => !on).map(({ name, how }) => `[setup] Off: ${name}. Needs ${how}.`),
	];
}

const api = { describeFeatures, listFeatures };
module.exports = api;
export type Api = typeof api;
