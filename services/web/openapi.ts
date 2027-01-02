import type { Json } from '../types.ts';

// The machine-readable description of /api/v1, served at /api/v1/openapi.json. docs/api.md explains the
// same for people; test/api.test.js checks that no route is missing here.

const text = { type: 'string' };
const count = { type: 'integer' };
const maybe = (schema: Json) => ({ ...schema, type: [schema.type, 'null'] });
const id = { type: 'string', pattern: '^\\d{15,25}$', description: 'Discord id, always text.' };
const list = (items: Json) => ({ type: 'array', items });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const object = (properties: Json, extra: Json = {}) => ({ type: 'object', properties, required: Object.keys(properties), ...extra });

const TOTALS = { messages: count, voiceSeconds: count };
const DAILY = list(object({ date: { type: 'string', format: 'date' }, ...TOTALS }));
const RANKS = object({ messages: maybe(count), voice: maybe(count) });

const schemas = {
	Error: object({ error: { type: 'string', enum: ['badRequest', 'badKey', 'notFound', 'privateUser', 'tooManyRequests', 'unavailable'] } }),
	Status: object({ version: count, timeZone: text, timezoneName: text, maxDays: count, guilds: count }),
	Guild: object({ id, name: text, icon: maybe(text), members: maybe(count), since: { type: 'string', format: 'date-time', description: 'When statistics were first turned on.' } }),
	Overview: object({
		days: count,
		since: { type: 'string', format: 'date-time' },
		...TOTALS,
		activeUsers: count,
		previous: object(TOTALS, { description: 'The same number of days just before.' }),
		daily: DAILY,
		ranks: { oneOf: [RANKS, { type: 'null' }], description: 'Only with ?user=.' },
		members: object({ count: maybe(count), change: maybe(count), onlineAverage: maybe(count), onlinePeak: maybe(count), idleAverage: maybe(count), dndAverage: maybe(count), joins: maybe(count), leaves: maybe(count) }),
	}),
	Heatmap: object({ messages: list(list(count)), voiceSeconds: list(list(count)) }, { description: 'Seven rows, Monday first, of 24 hours.' }),
	TopRow: { type: 'object', properties: { id: maybe(id), name: maybe(text), avatarUrl: maybe(text), public: { type: 'boolean' }, value: { type: 'integer', description: 'Messages, or seconds.' } }, required: ['id', 'name', 'value'] },
	Settings: object({
		statistics: object({
			ignoredChannels: list(id),
			voiceNotCounted: list({ type: 'string', enum: ['muted', 'deafened', 'alone', 'afk'] }),
			counters: list(object({ channelId: id, kind: text, template: text, days: count })),
			roles: list(object({ roleId: id, metric: text, threshold: count, days: count, permanent: { type: 'boolean' } })),
		}),
		autoParseChannels: list(id),
		voiceHubs: list(id),
	}),
	User: object({ id, private: { type: 'boolean' }, guilds: list(object({ guild: ref('Guild'), ...TOTALS, previous: object(TOTALS), daily: DAILY, ranks: RANKS })) }),
};

const query = (name: string, schema: Json, description: string) => ({ name, in: 'query', schema, description });
const inPath = (name: string, schema: Json) => ({ name, in: 'path', required: true, schema });
const VIEWER = query('viewer', id, 'Discord id of whoever will see the answer: 404 unless they manage the server.');
const DAYS = query('days', { type: 'integer', minimum: 1, maximum: 365, default: 14 }, 'The last days, today included.');
const SCOPE = [query('user', id, 'Only this person.'), query('channel', id, 'Only this channel.')];
const GUILD = inPath('guild', id);

function describeApi({ topKinds, server }: { topKinds: readonly string[]; server: string }) {
	const get = (summary: string, schema: Json, parameters: Json[] = []) => ({
		get: {
			summary,
			parameters,
			responses: {
				200: { description: 'OK', content: { 'application/json': { schema } } },
				default: { description: 'Refused or failed', content: { 'application/json': { schema: ref('Error') } } },
			},
		},
	});
	return {
		openapi: '3.1.0',
		info: { title: 'FinalBot API', version: '1', description: 'Server statistics, read only.', license: { name: 'AGPL-3.0-only', identifier: 'AGPL-3.0-only' } },
		servers: [{ url: `${server}/api/v1` }],
		security: [{ key: [] }],
		paths: {
			'/': get('Version and time zone', ref('Status')),
			'/guilds': get('Servers this key may read', list(ref('Guild')), [VIEWER]),
			'/guilds/{guild}': get('One server', ref('Guild'), [GUILD, VIEWER]),
			'/guilds/{guild}/overview': get('Totals, comparison and one value per day', ref('Overview'), [GUILD, DAYS, ...SCOPE, VIEWER]),
			'/guilds/{guild}/heatmap': get('Activity per weekday and hour', ref('Heatmap'), [GUILD, DAYS, VIEWER]),
			'/guilds/{guild}/top/{kind}': get('Ranking', list(ref('TopRow')), [GUILD, inPath('kind', { type: 'string', enum: topKinds }), DAYS, query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 10 }, 'Rows.'), ...SCOPE, VIEWER]),
			'/guilds/{guild}/settings': get('What was set with commands', ref('Settings'), [GUILD, VIEWER]),
			'/users/{user}': get('One person in every server this key may read', ref('User'), [inPath('user', id), DAYS]),
		},
		components: { schemas, securitySchemes: { key: { type: 'http', scheme: 'bearer' } } },
	};
}

const api = { describeApi };
module.exports = api;
export type Api = typeof api;
