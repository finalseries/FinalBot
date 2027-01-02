// The server log on the web page: who may change and read what. Discord's own answers are made up; the
// directory, the settings and the routes are the real ones.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogStore } = require('../services/serverLog/store.ts');
const { createStore } = require('../services/stats/store.ts');
const { startOfDay } = require('../services/stats/time.ts');
const { createWebApp } = require('../services/web/app.ts');
const { createDirectory } = require('../services/web/directory.ts');
const { createServerLog } = require('../services/web/serverLog.ts');
const { createSealer } = require('../services/web/session.ts');

const SECRET = 's'.repeat(32);
const [GUILD, OTHER] = ['100', '101'];
const [BOT, ADMIN, MANAGER] = ['400', '500', '501'];
const [STAFF, LOG, CHAT, VOICE, MUTE] = ['200', '201', '202', '203', '204'];
const [VIEW, SEND, EMBED, ATTACH, AUDIT, MANAGE] = [10n, 11n, 14n, 15n, 7n, 5n].map((bit) => 1n << bit);
const POST = SEND | EMBED | ATTACH;
const overwrite = (id, allow, deny) => ({ id, allow: String(allow), deny: String(deny) });
const CHANNELS = [
	{ id: VOICE, name: 'lobby', type: 2, position: 0, parent_id: null },
	{ id: LOG, name: 'log', type: 0, position: 1, parent_id: STAFF, permission_overwrites: [overwrite(GUILD, 0n, VIEW), overwrite('bots', VIEW, 0n)] },
	{ id: STAFF, name: 'staff', type: 4, position: 5, parent_id: null, permission_overwrites: [overwrite(GUILD, 0n, VIEW)] },
	{ id: CHAT, name: 'chat', type: 0, position: 3, parent_id: null },
	// The role may not write here, the bot itself may not either, whatever else it has.
	{ id: MUTE, name: 'mute', type: 0, position: 4, parent_id: null, permission_overwrites: [overwrite('bots', POST, 0n), overwrite(BOT, 0n, SEND)] },
];
const ROLES = { [BOT]: ['bots'], [ADMIN]: [], [MANAGER]: ['manage'] };

async function start(t) {
	const rest = {
		get: async (route) => {
			const [, , id, what, user] = route.split('/');
			if (route === '/users/@me') return { id: BOT };
			if (id !== GUILD || (user && !ROLES[user])) throw Object.assign(new Error('HTTP 404'), { status: 404 });
			if (what === 'channels') return CHANNELS;
			if (user) return { roles: ROLES[user] };
			return { id, owner_id: ADMIN, roles: [{ id, permissions: String(VIEW) }, { id: 'bots', permissions: String(POST | AUDIT) }, { id: 'manage', permissions: String(MANAGE) }] };
		},
	};
	// The token is the person: what they manage, and whether they see everything.
	const discord = {
		guilds: async (token) => [{ id: GUILD, name: 'Mine', icon: null, seesAll: token === ADMIN }, { id: OTHER, name: 'Without the bot', icon: null, seesAll: true }],
	};
	const store = createLogStore(':memory:');
	const stats = createStore(':memory:', { timeZone: 'Asia/Taipei' });
	store.setGuilds([GUILD]);
	store.setSees(true, false);
	const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-web-log-'));
	const serverLog = createServerLog({ store, directory: createDirectory(rest), timeZone: 'Asia/Taipei' });
	const server = createWebApp({ discord, store: stats, secret: SECRET, secure: false, distDir, sourceUrl: '', serverLog }).listen(0, '127.0.0.1');
	await new Promise((resolve) => server.once('listening', resolve));
	t.after(() => {
		server.close();
		store.close();
		stats.close();
		fs.rmSync(distDir, { recursive: true, force: true });
	});
	const ask = async (person, url, init = {}) => {
		const sealed = createSealer(SECRET).seal('session', { token: person, user: { id: person, name: `name of ${person}`, avatar: null } }, Date.now() + 60_000);
		const response = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { ...init, headers: { ...(person && { cookie: `finalbot_session=${sealed}` }), ...init.headers } });
		return { status: response.status, body: await response.json() };
	};
	const settings = async (person) => (await ask(person, `/guilds/${GUILD}/log/settings`)).body;
	const change = (person, body, headers = { 'x-finalbot': '1' }, guild = GUILD) =>
		ask(person, `/guilds/${guild}/log/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
	return { ask, change, settings, store };
}

test('the settings list the channels somebody can see, and what the bot lacks', async (t) => {
	const { settings, store } = await start(t);
	store.setChannel(GUILD, ['messages'], LOG);
	const mine = await settings(ADMIN);
	assert.deepEqual(mine.channels.map(({ name, kind, parent, public: isPublic, missing }) => [name, kind, parent, isPublic, missing]), [
		['chat', 'text', null, true, []],
		['mute', 'text', null, true, ['发送消息']],
		['lobby', 'voice', null, true, null],
		['staff', 'category', null, false, null],
		['log', 'text', 'staff', false, []],
	]);
	assert.deepEqual(mine.gaps, ['members']);
	assert.deepEqual(mine.categories[0], { id: 'messages', name: '讯息', channel: { id: LOG, name: 'log' } });
	const theirs = await settings(MANAGER);
	assert.deepEqual(theirs.channels.map(({ name }) => name), ['chat', 'mute', 'lobby']);
	assert.deepEqual([theirs.categories[0].channel, theirs.isAdmin], [{ id: LOG, name: null }, false]);
});

test('a manager changes where things are logged, only to a channel they see and the bot can use', async (t) => {
	const { change, store } = await start(t);
	assert.equal((await change(MANAGER, { categories: ['messages', 'voice'], channelId: CHAT })).status, 200);
	assert.equal((await change(MANAGER, { categories: ['voice'], channelId: null })).status, 200);
	assert.equal((await change(MANAGER, { ignore: VOICE, on: true })).status, 200);
	assert.deepEqual(store.guildLog(GUILD), { channels: { messages: CHAT }, ignored: [VOICE], keepDays: 90 });
	for (const [body, status, error] of [
		[{ categories: ['messages'], channelId: LOG }, 400, 'badRequest'],
		[{ categories: ['messages'], channelId: VOICE }, 400, 'badRequest'],
		[{ categories: ['messages'], channelId: '1' }, 400, 'badRequest'],
		[{ categories: ['messages'] }, 400, 'badRequest'],
		[{ categories: ['other'], channelId: CHAT }, 400, 'badRequest'],
		[{ categories: [], channelId: CHAT }, 400, 'badRequest'],
		[{ categories: ['messages'], channelId: MUTE }, 409, 'missingPermissions'],
		[{ ignore: LOG, on: true }, 400, 'badRequest'],
		[{ ignore: CHAT }, 400, 'badRequest'],
		// A channel that is fine doesn't vouch for another one.
		[{ ignore: LOG, on: true, channelId: CHAT }, 400, 'badRequest'],
		[{ keepDays: 30 }, 403, 'adminsOnly'],
		[{}, 403, 'adminsOnly'],
	]) assert.deepEqual(await change(MANAGER, body), { status, body: { error } }, JSON.stringify(body));
	assert.deepEqual(store.guildLog(GUILD), { channels: { messages: CHAT }, ignored: [VOICE], keepDays: 90 });
	// One they can't see stays on the list, or what is deleted there would show up where they can read it.
	// An administrator takes it off, and so one that is gone.
	for (const hidden of [LOG, '1']) {
		store.setIgnored(GUILD, hidden, true);
		assert.deepEqual(await change(MANAGER, { ignore: hidden, on: false }), { status: 403, body: { error: 'adminsOnly' } });
		assert.ok(store.ignored(GUILD).includes(hidden));
		assert.equal((await change(ADMIN, { ignore: hidden, on: false })).status, 200);
	}
	assert.deepEqual(store.ignored(GUILD), [VOICE]);
	// What was never on it changes nothing and leaves no entry, whatever it says.
	const entries = () => store.entries(GUILD, { limit: 50 }).length;
	const before = entries();
	assert.ok(before > 0);
	assert.equal((await change(MANAGER, { ignore: '0>\n**Made up**', on: false })).status, 200);
	assert.equal((await change(MANAGER, { ignore: VOICE, on: true })).status, 200);
	assert.equal(entries(), before);
});

test('changes only from this page, signed in, where the bot is', async (t) => {
	const { change, ask } = await start(t);
	const body = { ignore: CHAT, on: true };
	assert.equal((await change(ADMIN, body, {})).status, 403);
	assert.equal((await change('', body)).status, 401);
	assert.equal((await change(ADMIN, body, undefined, OTHER)).status, 404);
	assert.equal((await ask(ADMIN, `/guilds/${OTHER}/log/settings`)).status, 404);
	// The log alone doesn't open the statistics.
	assert.equal((await ask(ADMIN, `/guilds/${GUILD}/overview`)).status, 404);
	const { guilds, timeZone } = (await ask(MANAGER, '/me')).body;
	assert.deepEqual([guilds, timeZone], [[{ id: GUILD, name: 'Mine', icon: null, stats: false, log: true, admin: false }], 'Asia/Taipei']);
});

test('only the owner and administrators read the entries', async (t) => {
	const { ask, change, store } = await start(t);
	assert.equal((await change(ADMIN, { keepDays: 8 })).status, 400);
	assert.equal((await change(ADMIN, { keepDays: 7 })).status, 200);
	store.record(GUILD, { category: 'messages', title: '批量删除讯息', color: 1, text: 'x', names: {}, file: 'secret' });
	for (const url of [`/guilds/${GUILD}/log`, `/guilds/${GUILD}/log/2/file`]) assert.deepEqual(await ask(MANAGER, url), { status: 403, body: { error: 'adminsOnly' } });
	assert.equal((await ask('', `/guilds/${GUILD}/log`)).status, 401);
	assert.deepEqual((await ask(ADMIN, `/guilds/${GUILD}/log/2/file`)).body, { text: 'secret' });
	assert.equal((await ask(ADMIN, `/guilds/${GUILD}/log/1/file`)).status, 404);

	// A change from the page is an entry itself.
	await change(MANAGER, { categories: ['voice'], channelId: CHAT });
	const [changed] = (await ask(ADMIN, `/guilds/${GUILD}/log?category=server`)).body.entries;
	assert.match(changed.text, /<@501>[^]*语音\*\*：发到 <#202>/);
	assert.deepEqual(changed.names, { [MANAGER]: 'name of 501', [CHAT]: 'chat' });

	for (let i = 0; i < 60; i++) store.record(GUILD, { category: 'voice', title: 'v', color: 1, text: String(i), names: {} });
	const first = (await ask(ADMIN, `/guilds/${GUILD}/log?category=voice`)).body;
	assert.equal(first.entries.length, 50);
	const second = (await ask(ADMIN, `/guilds/${GUILD}/log?category=voice&before=${first.next}`)).body;
	assert.deepEqual([second.entries.length, second.entries[0].text, second.next], [10, '9', null]);
	const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format();
	assert.equal((await ask(ADMIN, `/guilds/${GUILD}/log?category=voice&from=${today}&to=${today}`)).body.entries.length, 50);
	assert.equal((await ask(ADMIN, `/guilds/${GUILD}/log?to=2020-01-01`)).body.entries.length, 0);
	for (const query of ['category=x', 'from=yesterday', 'from=2027-13-01', 'before=x', 'q=a&q=b', `q=${'x'.repeat(101)}`]) assert.equal((await ask(ADMIN, `/guilds/${GUILD}/log?${query}`)).status, 400, query);
});

test('a day begins at midnight there, also off the full hour and when clocks change', () => {
	assert.equal(new Date(startOfDay('2027-01-02', 'Asia/Taipei')).toISOString(), '2027-01-01T16:00:00.000Z');
	assert.equal(new Date(startOfDay('2027-01-02', 'Asia/Kolkata', 1)).toISOString(), '2027-01-02T18:30:00.000Z');
	assert.equal(new Date(startOfDay('2027-03-29', 'Europe/London')).toISOString(), '2027-03-28T23:00:00.000Z');
	assert.equal(startOfDay('2027-13-01', 'Asia/Taipei'), NaN);
});
