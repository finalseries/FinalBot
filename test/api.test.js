// /api/v1 for other programs: a running server, the real statistics store, and a stand-in for Discord.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../services/stats/store.ts');
const { createApi, readKeys } = require('../services/web/api.ts');
const { createWebApp } = require('../services/web/app.ts');
const { createDirectory } = require('../services/web/directory.ts');

const KEY = 'k'.repeat(32);
const GUILD = '100000000000000001';
const OTHER = '100000000000000002';
const GONE = '100000000000000003';
const OFF = '100000000000000004';
const [OPEN, HIDDEN, NEVER] = ['200000000000000001', '200000000000000002', '200000000000000003'];
const [OWNER, MANAGER, ADMIN, MEMBER, SHY] = ['1', '2', '3', '4', '5'].map((digit) => `30000000000000000${digit}`);

const guild = (id, name) => ({
	id, name, icon: null, owner_id: OWNER, approximate_member_count: 42,
	roles: [{ id, permissions: '1024' }, { id: 'manage', permissions: '32' }, { id: 'admin', permissions: '8' }],
});
const MEMBERS = { [OWNER]: [], [MANAGER]: ['manage'], [ADMIN]: ['admin'], [MEMBER]: [], [SHY]: [] };

async function start(t, { keys = [KEY], discord, now } = {}) {
	const asked = [];
	const refuse = (status) => Promise.reject(Object.assign(new Error(`HTTP ${status}`), { status }));
	const rest = {
		get: async (route) => {
			asked.push(route);
			if (discord) return discord(route);
			const [, , id, , user] = route.split('/');
			if (id === GONE) return refuse(403);
			if (!user) return guild(id, id === GUILD ? 'First' : 'Second');
			return id === GUILD && MEMBERS[user] ? { roles: MEMBERS[user] } : refuse(404);
		},
	};
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-api-'));
	const store = createStore(':memory:', { timeZone: 'Asia/Taipei' });
	for (const id of [GUILD, OTHER, GONE, OFF]) store.turnOn(id);
	store.turnOff(OFF);
	const hour = Math.floor(Date.now() / 3600000);
	const said = (userId, channelId, count) => ({ guildId: GUILD, hour, channelId, userId, count });
	store.setPrivate(SHY, true);
	store.add({
		messages: [said(MEMBER, OPEN, 5), said(OWNER, HIDDEN, 3), said(SHY, OPEN, 2)],
		voice: [{ guildId: GUILD, hour, channelId: HIDDEN, userId: MEMBER, state: 0, seconds: 60 }],
		activities: [{ guildId: GUILD, hour, name: 'Chess', seconds: 90 }],
		members: [],
		users: [{ guildId: GUILD, userId: MEMBER, name: 'Mia', avatarUrl: null }],
		channels: [{ guildId: GUILD, channelId: OPEN, name: 'general', public: true }, { guildId: GUILD, channelId: HIDDEN, name: 'staff', public: false }],
	});
	const api = keys && createApi({ keys, store, directory: createDirectory(rest), dataDir, server: 'https://bot.test', now });
	const server = createWebApp({ discord: null, store, secret: 's'.repeat(32), secure: true, distDir: dataDir, sourceUrl: '', api }).listen(0, '127.0.0.1');
	await new Promise((resolve) => server.once('listening', resolve));
	t.after(() => {
		server.close();
		store.close();
		fs.rmSync(dataDir, { recursive: true, force: true });
	});
	const get = async (url, key = KEY) => {
		const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${url}`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
		return { status: response.status, body: await response.json(), headers: response.headers };
	};
	return { get, asked, dataDir, store, routes: api ? api.stack.flatMap(({ route }) => (route ? [route.path] : [])) : [] };
}

test('only a key opens the API', async (t) => {
	const { get, asked } = await start(t, { keys: [KEY, 'n'.repeat(40)] });
	for (const key of [null, 'wrong', `${KEY}x`, KEY.slice(1)]) {
		const { status, body } = await get('/guilds', key);
		assert.deepEqual([status, body], [401, { error: 'badKey' }]);
	}
	assert.equal(asked.length, 0);
	const { status, body, headers } = await get('/', 'n'.repeat(40));
	assert.equal(status, 200);
	assert.deepEqual(body, { version: 1, timeZone: 'Asia/Taipei', timezoneName: '台北标准时间', maxDays: 365, guilds: 3 });
	assert.equal(headers.get('cache-control'), 'no-store');
	assert.equal(headers.get('access-control-allow-origin'), null);
	// Without a bot token there is no API at all.
	assert.equal((await (await start(t, { keys: null })).get('/guilds')).status, 404);
});

test('a server\'s own key opens that server only, until it is removed', async (t) => {
	const { get, store } = await start(t, { keys: [] });
	const list = t.mock.method(store, 'enabledGuilds');
	const key = `fb_${'a'.repeat(43)}`;
	store.addApiKey(GUILD, { key, name: 'site', createdBy: MANAGER });
	assert.equal((await get('/', key)).body.guilds, 1);
	assert.deepEqual((await get('/guilds', key)).body.map(({ id }) => id), [GUILD]);
	assert.equal((await get(`/guilds/${GUILD}/overview`, key)).body.messages, 10);
	assert.equal((await get(`/guilds/${OTHER}/overview`, key)).status, 404);
	assert.deepEqual((await get(`/users/${MEMBER}`, key)).body.guilds.map((one) => one.guild.id), [GUILD]);
	assert.equal((await get(`/guilds/${GUILD}/overview?viewer=${MEMBER}`, key)).status, 404);
	// Naming the owner as the viewer must not uncover channels that whoever made the key may not see.
	const rows = (await get(`/guilds/${GUILD}/top/message_channels?viewer=${OWNER}`, key)).body;
	assert.deepEqual(rows.map(({ name }) => name), ['general', null]);
	assert.equal((await get(`/guilds/${GUILD}/overview?viewer=${OWNER}&channel=${HIDDEN}`, key)).status, 404);
	store.turnOff(GUILD);
	assert.equal((await get(`/guilds/${GUILD}/overview`, key)).status, 404);
	assert.equal((await get('/', key)).body.guilds, 0);
	assert.deepEqual((await get('/guilds', key)).body, []);
	assert.deepEqual((await get(`/users/${MEMBER}`, key)).body.guilds, []);
	store.turnOn(GUILD);
	assert.equal((await get(`/guilds/${GUILD}/overview`, key)).body.messages, 10);
	assert.equal(list.mock.callCount(), 0);
	store.removeApiKey(GUILD, 'site');
	assert.equal((await get('/', key)).status, 401);
});

test('single-server routes check only the requested server and give both keys the same public data', async (t) => {
	const { get, store, asked } = await start(t);
	const key = 's'.repeat(32);
	store.addApiKey(GUILD, { key, name: 'site', createdBy: MANAGER });
	const list = t.mock.method(store, 'enabledGuilds');
	const enabled = t.mock.method(store, 'isEnabled');
	assert.equal((await get(`/guilds/${OTHER}?viewer=bad`, key)).status, 400);
	assert.equal((await get(`/guilds/${OTHER}`, key)).status, 404);
	assert.equal(enabled.mock.callCount(), 0);
	assert.equal((await get(`/guilds/${OFF}`)).status, 404);
	assert.deepEqual(asked, []);

	const paths = ['', '/overview', '/heatmap', '/top/message_channels', '/settings'];
	for (const suffix of paths) {
		const url = `/guilds/${GUILD}${suffix}`;
		const operator = await get(url);
		const scoped = await get(url, key);
		assert.equal(operator.status, 200, url);
		assert.deepEqual([scoped.status, scoped.body], [operator.status, operator.body], url);
	}
	assert.deepEqual(enabled.mock.calls.map((call) => call.arguments[0]), [OFF, ...Array(paths.length * 2).fill(GUILD)]);
	assert.equal(list.mock.callCount(), 0);
});

test('a slow directory can share an administrator lookup without sharing channel access between keys', async (t) => {
	const { get, store, asked } = await start(t, { discord: async (route) => {
		await new Promise((resolve) => setImmediate(resolve));
		return route.endsWith(ADMIN) ? { roles: MEMBERS[ADMIN] } : guild(GUILD, 'First');
	} });
	const key = 's'.repeat(32);
	store.addApiKey(GUILD, { key, name: 'site', createdBy: MANAGER });
	const url = `/guilds/${GUILD}/overview?viewer=${ADMIN}&channel=${HIDDEN}`;
	const [operator, scoped] = await Promise.all([get(url), get(url, key)]);
	assert.equal(operator.body.messages, 3);
	assert.deepEqual([scoped.status, scoped.body], [404, { error: 'notFound' }]);
	assert.deepEqual(asked, [`/guilds/${GUILD}`, `/guilds/${GUILD}/members/${ADMIN}`]);
});

test('a key that asks too often waits; others and the next minute are not affected', async (t) => {
	let at = 60_000_000;
	const { get, store } = await start(t, { now: () => at });
	const key = `fb_${'b'.repeat(43)}`;
	store.addApiKey(GUILD, { key, name: 'site', createdBy: MANAGER });
	at += 15_000;
	for (let i = 0; i < 120; i++) assert.equal((await get('/', key)).status, 200);
	const refused = await get('/', key);
	assert.deepEqual([refused.status, refused.body, refused.headers.get('retry-after')], [429, { error: 'tooManyRequests' }, '45']);
	assert.equal((await get('/')).status, 200);
	at += 45_000;
	assert.equal((await get('/', key)).status, 200);
});

test('the description needs no key, names every route, and fits the answers', async (t) => {
	const { get, routes } = await start(t);
	const { body: spec } = await get('/openapi.json', null);
	assert.equal(spec.servers[0].url, 'https://bot.test/api/v1');
	assert.deepEqual(Object.keys(spec.paths).sort(), routes.filter((route) => route !== '/openapi.json').map((route) => route.replace(/:(\w+)/g, '{$1}')).sort());
	const resolve = (schema) => (schema.$ref ? spec.components.schemas[schema.$ref.split('/').at(-1)] : schema);
	function check(value, given, where) {
		const schema = resolve(given);
		if (schema.oneOf) return value === null || check(value, schema.oneOf[0], where);
		const types = [schema.type].flat();
		const type = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
		assert.ok(types.includes(type), `${where}: ${type}, described as ${types}`);
		if (type === 'array') value.forEach((one, index) => check(one, schema.items, `${where}[${index}]`));
		if (type !== 'object') return undefined;
		for (const name of schema.required) assert.ok(name in value, `${where}.${name} is missing`);
		for (const [name, one] of Object.entries(value)) {
			assert.ok(schema.properties[name], `${where}.${name} is not described`);
			check(one, schema.properties[name], `${where}.${name}`);
		}
		return undefined;
	}
	const fill = { '{guild}': GUILD, '{user}': MEMBER };
	for (const [route, { get: operation }] of Object.entries(spec.paths)) {
		for (const kind of route.includes('{kind}') ? ['message_users', 'voice_channels', 'activities'] : ['']) {
			const url = route.replace(/\{\w+\}/g, (name) => fill[name] ?? kind);
			const { status, body } = await get(url);
			assert.equal(status, 200, url);
			check(body, operation.responses[200].content['application/json'].schema, url);
		}
	}
});

test('short keys are ignored, with a warning that does not show them', (t) => {
	const warn = t.mock.method(console, 'warn', () => undefined);
	assert.deepEqual(readKeys(` ${KEY}, short-one,`), [KEY]);
	assert.doesNotMatch(warn.mock.calls[0].arguments.join(' '), /short-one/);
	assert.deepEqual(readKeys(''), []);
});

test('the list reads the guild scope once and validates viewer even with no guilds', async (t) => {
	const { get, store } = await start(t);
	const enabled = t.mock.method(store, 'enabledGuilds');
	assert.equal((await get('/guilds')).status, 200);
	assert.equal(enabled.mock.callCount(), 1);
	for (const id of [GUILD, OTHER, GONE]) store.turnOff(id);
	assert.deepEqual((await get('/guilds')).body, []);
	assert.equal((await get('/guilds?viewer=bad')).status, 400);
});

test('servers: all of them, or the ones a viewer manages', async (t) => {
	const { get, asked } = await start(t);
	const { body } = await get('/guilds');
	// Not the one the bot left, nor the one with statistics off.
	assert.deepEqual(body.map(({ id, name, members }) => [id, name, members]), [[GUILD, 'First', 42], [OTHER, 'Second', 42]]);
	assert.ok(Date.parse(body[0].since));
	const seenBy = async (viewer) => (await get(`/guilds?viewer=${viewer}`)).body.map(({ id }) => id);
	assert.deepEqual(await seenBy(MANAGER), [GUILD]);
	assert.deepEqual(await seenBy(ADMIN), [GUILD]);
	assert.deepEqual(await seenBy(MEMBER), []);
	assert.deepEqual(await seenBy('399999999999999999'), []);
	const before = asked.length;
	await seenBy(MANAGER);
	assert.equal(asked.length, before);
	assert.equal((await get(`/guilds/${GUILD}`)).body.name, 'First');
});

test('a viewer without the right, a server that is off and one that is not there look the same', async (t) => {
	const { get } = await start(t);
	for (const url of [`/guilds/${GUILD}/overview?viewer=${MEMBER}`, `/guilds/${OFF}/overview`, `/guilds/${GONE}/heatmap`, '/guilds/199999999999999999/settings', `/guilds/${GUILD}/top/secrets`, '/nothing']) {
		const { status, body } = await get(url);
		assert.deepEqual([status, body], [404, { error: 'notFound' }], url);
	}
	for (const url of ['/guilds/abc', '/guilds?viewer=abc', '/guilds?viewer=', `/guilds?viewer=${OWNER}&viewer=${MEMBER}`, `/guilds/${GUILD}/overview?days=0`, `/guilds/${GUILD}/overview?days=366`, `/guilds/${GUILD}/overview?days=1.5`, `/guilds/${GUILD}/top/voice_users?limit=101`, `/guilds/${GUILD}/top/activities?user=${MEMBER}`]) {
		assert.deepEqual((await get(url)).status, 400, url);
	}
});

test('numbers of a server, a person and a channel', async (t) => {
	const { get } = await start(t);
	const { body } = await get(`/guilds/${GUILD}/overview?days=7`);
	assert.deepEqual([body.messages, body.voiceSeconds, body.daily.length, body.ranks], [10, 60, 7, null]);
	const mia = (await get(`/guilds/${GUILD}/overview?user=${MEMBER}`)).body;
	assert.deepEqual([mia.messages, mia.ranks], [5, { messages: 1, voice: 1 }]);
	assert.equal((await get(`/guilds/${GUILD}/overview?channel=${OPEN}`)).body.messages, 7);
	assert.equal((await get(`/guilds/${GUILD}/heatmap?days=1`)).body.messages.flat().reduce((a, b) => a + b), 10);
	assert.deepEqual((await get(`/guilds/${GUILD}/top/message_users?limit=1`)).body, [{ id: MEMBER, name: 'Mia', avatarUrl: null, value: 5 }]);
	assert.deepEqual((await get(`/guilds/${GUILD}/top/activities`)).body, [{ id: null, name: 'Chess', value: 90 }]);
});

test('channels that are not public are only named for a viewer who sees them all', async (t) => {
	const { get } = await start(t);
	const names = async (query) => (await get(`/guilds/${GUILD}/top/message_channels${query}`)).body.map(({ name }) => name);
	assert.deepEqual(await names(''), ['general', null]);
	assert.deepEqual(await names(`?viewer=${MANAGER}`), ['general', null]);
	assert.deepEqual(await names(`?viewer=${ADMIN}`), ['general', 'staff']);
	assert.deepEqual(await names(`?viewer=${OWNER}`), ['general', 'staff']);
	const status = async (channel, viewer = '') => (await get(`/guilds/${GUILD}/overview?channel=${channel}${viewer}`)).status;
	assert.deepEqual([await status(HIDDEN), await status(NEVER), await status(HIDDEN, `&viewer=${ADMIN}`)], [404, 404, 200]);
});

test('one person: their servers, and nothing about somebody in privacy mode', async (t) => {
	const { get } = await start(t);
	const { body } = await get(`/users/${MEMBER}?days=30`);
	assert.deepEqual(body.guilds.map((one) => [one.guild.name, one.messages, one.voiceSeconds, one.ranks.messages, one.daily.length]), [['First', 5, 60, 1, 30]]);
	assert.deepEqual((await get(`/users/${SHY}`)).body, { id: SHY, private: true, guilds: [] });
	const refused = await get(`/guilds/${GUILD}/overview?user=${SHY}`);
	assert.deepEqual([refused.status, refused.body], [404, { error: 'privateUser' }]);
});

test('settings of this server only', async (t) => {
	const { get, dataDir, store } = await start(t);
	const empty = (await get(`/guilds/${GUILD}/settings`)).body;
	assert.deepEqual(empty, { statistics: { ignoredChannels: [], voiceNotCounted: ['afk'], counters: [], roles: [] }, autoParseChannels: [], voiceHubs: [] });
	store.ignore(GUILD, { channels: [OPEN] });
	fs.writeFileSync(path.join(dataDir, 'auto-parse-channels.json'), JSON.stringify({ version: 1, channels: { a: { guildId: GUILD, by: OWNER }, b: { guildId: OTHER, by: OWNER } } }));
	fs.writeFileSync(path.join(dataDir, 'voice-hubs.json'), JSON.stringify({ hubs: { c: GUILD, d: OTHER } }));
	const { body } = await get(`/guilds/${GUILD}/settings`);
	assert.deepEqual([body.statistics.ignoredChannels, body.autoParseChannels, body.voiceHubs], [[OPEN], ['a'], ['c']]);
});

test('when Discord is down the answer says so, and the next request asks again', async (t) => {
	t.mock.method(console, 'warn', () => undefined);
	let down = true;
	const { get } = await start(t, { discord: async () => {
		if (down) throw Object.assign(new Error('HTTP 500'), { status: 500 });
		return guild(GUILD, 'First');
	} });
	const failed = await get(`/guilds/${GUILD}`);
	assert.deepEqual([failed.status, failed.body], [502, { error: 'unavailable' }]);
	down = false;
	assert.equal((await get(`/guilds/${GUILD}`)).status, 200);
});
