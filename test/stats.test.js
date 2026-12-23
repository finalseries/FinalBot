// /stats, /stats-admin and the tracking behind them, against a stand-in for the admin's HTTP API.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const { Collection, Events, PermissionFlagsBits, PermissionsBitField } = require('discord.js');

const G = '100000000000000001';
const TEXT = '200000000000000001';
const HIDDEN = '200000000000000002';
const VOICE_ROOM = '200000000000000003';
const AFK = '200000000000000004';
const ROLE = '400000000000000001';

const requests = [];
let answers = {};
const server = http.createServer(async (request, response) => {
	let body = '';
	for await (const chunk of request) body += chunk;
	const path = request.url.replace('/api/v1/bot/internal/stats', '');
	requests.push({ method: request.method, path, body: body ? JSON.parse(body) : undefined });
	const answer = answers[`${request.method} ${path.split('?')[0]}`];
	const data = typeof answer === 'function' ? answer(path) : answer;
	response.statusCode = data?.status ?? 200;
	response.setHeader('content-type', 'application/json');
	response.end(JSON.stringify(data?.status ? { success: false, msg: data.msg } : { success: true, data: data ?? {} }));
});

let tracker, replies, admin, counters, roles;
before(async () => {
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	process.env.ADMIN_API_URL = `http://127.0.0.1:${server.address().port}`;
	process.env.ADMIN_API_TOKEN = 'test';
	tracker = require('../services/stats/tracker.ts');
	replies = require('../services/stats/replies.ts');
	admin = require('../services/stats/admin.ts');
	counters = require('../services/stats/counters.ts');
	roles = require('../services/stats/roles.ts');
});
after(() => {
	server.closeAllConnections();
	server.close();
});

const config = (extra) => ({ guildId: G, enabled: true, ignoredChannels: [], voiceExclude: 8, counters: [], roles: [], ...extra });
const overview = {
	days: 14, since: '2026-01-01T00:00:00Z', messages: 120, voiceSeconds: 5400, activeUsers: 3,
	previous: { messages: 100, voiceSeconds: 0 },
	daily: [{ date: '2026-12-24', messages: 120, voiceSeconds: 5400 }],
	ranks: { messages: 2, voice: null },
	members: { count: 50, change: -2, onlineAverage: 9, onlinePeak: 20, joins: null, leaves: null },
};

beforeEach(() => {
	requests.length = 0;
	answers = {};
	tracker.saveConfig(config());
	tracker.savePrivacy('300000000000000009', false);
});

const all = new PermissionsBitField(PermissionsBitField.All);
const none = new PermissionsBitField(0n);

function fakeGuild(extra = {}) {
	const guild = {
		id: G, name: 'Test', available: true, ownerId: 'owner', afkChannelId: AFK, iconURL: () => null,
		approximateMemberCount: 1234, approximatePresenceCount: 56,
		roles: { everyone: { id: G }, cache: new Collection() },
		channels: { cache: new Collection() },
		voiceStates: { cache: new Collection() },
		presences: { cache: new Collection() },
		members: { me: { permissions: all } },
		...extra,
	};
	const channel = (id, name, open) => guild.channels.cache.set(id, {
		id, name, guildId: G, guild, isThread: () => false,
		permissionsFor: (who) => (open || who !== guild.roles.everyone ? all : none),
		async setName(value) { this.name = value; },
	});
	channel(TEXT, 'general', true);
	channel(HIDDEN, 'staff', false);
	channel(VOICE_ROOM, 'lounge', true);
	channel(AFK, 'afk', true);
	return guild;
}

function fakeInteraction(guild, { sub, group = null, options = {}, member = {}, permissions = none }) {
	const sent = [];
	const user = { id: '300000000000000001', bot: false, displayName: 'Ann', displayAvatarURL: () => null };
	return {
		sent, guild, guildId: G, user, memberPermissions: permissions,
		member: { id: user.id, displayName: 'Ann', displayAvatarURL: () => null, ...member },
		channel: guild.channels.cache.get(TEXT),
		inCachedGuild: () => true,
		options: {
			getSubcommand: () => sub,
			getSubcommandGroup: () => group,
			getMember: () => null,
			...Object.fromEntries(['getString', 'getInteger', 'getBoolean', 'getUser', 'getChannel', 'getRole'].map((name) => [name, (key) => options[key] ?? null])),
		},
		reply: async (payload) => sent.push(['reply', payload]),
		deferReply: async (payload) => sent.push(['defer', payload]),
		editReply: async (payload) => sent.push(['edit', payload]),
	};
}

const lastText = (interaction) => {
	const [, payload] = interaction.sent.at(-1);
	return typeof payload === 'string' ? payload : payload.content;
};

test('messages and voice reach the admin, without bots, system messages or content', async () => {
	const client = new EventEmitter();
	const guild = fakeGuild();
	client.guilds = { cache: new Collection([[G, guild]]), fetch: async () => guild };
	guild.client = client;
	answers['GET /config'] = { guilds: [config()], privateUsers: ['300000000000000009'] };

	const voice = (id, channelId, extra) => guild.voiceStates.cache.set(id, { id, channelId, guild, mute: false, deaf: false, member: { id, displayName: id, user: { bot: false }, displayAvatarURL: () => null }, ...extra });
	voice('300000000000000001', VOICE_ROOM, { mute: true });
	const { tick } = tracker.startTracking(client);
	await tick();

	const message = (extra) => ({
		guildId: G, inGuild: () => true, content: 'secret words', system: false, webhookId: null,
		author: { id: '300000000000000001', bot: false, displayName: 'Ann', displayAvatarURL: () => null },
		member: null, channel: guild.channels.cache.get(TEXT), ...extra,
	});
	client.emit(Events.MessageCreate, message());
	client.emit(Events.MessageCreate, message({ channel: { isThread: () => true, parent: guild.channels.cache.get(TEXT) } }));
	client.emit(Events.MessageCreate, message({ system: true }));
	client.emit(Events.MessageCreate, message({ webhookId: '1' }));
	client.emit(Events.MessageCreate, message({ author: { id: '2', bot: true } }));
	client.emit(Events.MessageCreate, message({ guildId: '999' }));
	client.emit(Events.MessageCreate, message({ author: { id: '300000000000000009', bot: false, displayName: 'Hidden', displayAvatarURL: () => null } }));
	await new Promise((resolve) => setImmediate(resolve));
	await tick();

	const reports = requests.filter(({ path }) => path === '/report').map(({ body }) => body);
	const messages = reports.flatMap((report) => report.messages ?? []);
	assert.deepEqual(messages.map(({ userId, channelId, count }) => [userId, channelId, count]), [['300000000000000001', TEXT, 2], ['300000000000000009', TEXT, 1]]);
	assert.deepEqual(reports.flatMap((report) => report.users ?? []).map(({ name }) => name), ['Ann']);
	assert.doesNotMatch(JSON.stringify(reports), /secret words|Hidden/);
});

test('an admin that is away is mentioned once, and the last settings stay', async (t) => {
	const warn = t.mock.method(console, 'warn', () => undefined);
	const client = new EventEmitter();
	client.guilds = { cache: new Collection() };
	answers['GET /config'] = { status: 503, msg: 'away' };
	const { tick } = tracker.startTracking(client);
	await tick();
	await tick();
	assert.equal(warn.mock.callCount(), 1);
	assert.equal(requests.filter(({ path }) => path === '/config').length, 2);
	assert.equal(tracker.guildConfig(G).enabled, true);
});

test('the server overview shows totals, the change and a chart', async () => {
	answers[`GET /guilds/${G}/overview`] = overview;
	const interaction = fakeInteraction(fakeGuild(), { sub: 'server' });
	await replies.executeStats(interaction);
	const [, payload] = interaction.sent.at(-1);
	const fields = Object.fromEntries(payload.embeds[0].toJSON().fields.map(({ name, value }) => [name, value]));
	assert.deepEqual(fields, { 讯息: '120 则\n▲ 20%（比前 14 天）', 语音: '1.5 小时', 活跃的人: '3 人', 成员: '50 人（−2）', 在线: '平均 9\n最多 20' });
	assert.equal(payload.files.length, 1);
	assert.deepEqual(payload.allowedMentions, { parse: [] });
});

test('only server managers get the link to the web page, and only when there is one', async (t) => {
	answers[`GET /guilds/${G}/overview`] = overview;
	t.after(() => delete process.env.WEB_PUBLIC_URL);
	const components = async (permissions) => {
		const interaction = fakeInteraction(fakeGuild(), { sub: 'server', permissions });
		await replies.executeStats(interaction);
		return interaction.sent.at(-1)[1].components;
	};
	assert.deepEqual(await components(all), []);
	process.env.WEB_PUBLIC_URL = 'https://bot.test/';
	assert.deepEqual(await components(none), []);
	assert.equal((await components(all))[0].toJSON().components[0].url, `https://bot.test/servers/${G}`);
});

test('hidden and deleted channels are not named in a public ranking', async () => {
	answers[`GET /guilds/${G}/top`] = [
		{ id: TEXT, name: 'general', public: true, value: 9 },
		{ id: HIDDEN, name: 'staff', public: false, value: 8 },
		{ id: '1', name: 'old-secret', public: false, value: 7 },
		{ id: '2', name: 'old', public: true, value: 6 },
	];
	const interaction = fakeInteraction(fakeGuild(), { sub: 'top', options: { type: 'message_channels' } });
	await replies.executeStats(interaction);
	const { description } = interaction.sent.at(-1)[1].embeds[0].toJSON();
	assert.match(description, new RegExp(`1\\. <#${TEXT}> · 9 则\n2\\. （非公开频道） · 8 则\n3\\. （已删除的频道） · 7 则\n4\\. #old（已删除） · 6 则`));
	assert.doesNotMatch(description, /staff|secret/);
});

test('a hidden channel is only answered to whoever may see it, and only to them', async () => {
	answers[`GET /guilds/${G}/overview`] = overview;
	answers[`GET /guilds/${G}/top`] = [];
	const guild = fakeGuild();
	const allowed = fakeInteraction(guild, { sub: 'channel', options: { channel: guild.channels.cache.get(HIDDEN) } });
	await replies.executeStats(allowed);
	assert.ok(allowed.sent[0][1].flags);
	const refused = fakeInteraction(guild, { sub: 'channel', options: { channel: { ...guild.channels.cache.get(HIDDEN), permissionsFor: () => none } } });
	requests.length = 0;
	await replies.executeStats(refused);
	assert.match(lastText(refused), /看不到这个频道/);
	assert.equal(requests.length, 0);
});

test('without tracking /stats says how to turn it on; private people have no page', async () => {
	tracker.savePrivacy('300000000000000009', true);
	const hidden = fakeInteraction(fakeGuild(), { sub: 'user', options: { user: { id: '300000000000000009', bot: false } } });
	await replies.executeStats(hidden);
	assert.match(lastText(hidden), /隐私模式/);
	tracker.dropConfig(G);
	const interaction = fakeInteraction(fakeGuild(), { sub: 'server' });
	await replies.executeStats(interaction);
	assert.match(lastText(interaction), /stats-admin on/);
	assert.equal(requests.length, 0);
});

test('voice settings flip only the bits that were given', async () => {
	answers[`PUT /guilds/${G}`] = () => config({ voiceExclude: requests.at(-1).body.voiceExclude });
	const interaction = fakeInteraction(fakeGuild(), { sub: 'voice', options: { afk: true, alone: false } });
	await admin.executeStatsAdmin(interaction);
	assert.deepEqual(requests.at(-1).body, { voiceExclude: 4 });
	assert.match(lastText(interaction), /语音不计入\*\*：独自一人\n/);
	assert.equal(tracker.guildConfig(G).voiceExclude, 4);
});

test('deleting everything needs the server name', async () => {
	const wrong = fakeInteraction(fakeGuild(), { sub: 'delete', options: { confirm: 'yes' } });
	await admin.executeStatsAdmin(wrong);
	assert.equal(requests.length, 0);
	const right = fakeInteraction(fakeGuild(), { sub: 'delete', options: { confirm: 'Test' } });
	await admin.executeStatsAdmin(right);
	assert.deepEqual(requests.map(({ method, path }) => [method, path]), [['DELETE', `/guilds/${G}`]]);
	assert.equal(tracker.guildConfig(G), null);
});

function fakeRole(guild, extra = {}) {
	const role = {
		id: ROLE, name: 'active', guild, managed: false, editable: true, toString: () => `<@&${ROLE}>`,
		permissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), ...extra,
	};
	guild.roles.cache.set(ROLE, role);
	return role;
}

test('a role is refused when it has powers, or outranks whoever asks', async () => {
	const powers = fakeGuild();
	const options = { role: { id: ROLE }, type: 'messages', amount: 5 };
	fakeRole(powers, { permissions: new PermissionsBitField(PermissionFlagsBits.ManageMessages) });
	const first = fakeInteraction(powers, { group: 'role', sub: 'add', options, member: { permissions: all, roles: { highest: { comparePositionTo: () => 1 } } } });
	await admin.executeStatsAdmin(first);
	assert.match(lastText(first), /带有管理权限/);

	const guild = fakeGuild();
	fakeRole(guild);
	const second = fakeInteraction(guild, { group: 'role', sub: 'add', options, member: { permissions: all, roles: { highest: { comparePositionTo: () => 0 } } } });
	await admin.executeStatsAdmin(second);
	assert.match(lastText(second), /你要有/);
	assert.equal(requests.length, 0);

	answers[`PUT /guilds/${G}/roles/${ROLE}`] = config({ roles: [{ roleId: ROLE, metric: 'messages', threshold: 5, days: 7, permanent: false }] });
	const third = fakeInteraction(guild, { group: 'role', sub: 'add', options, member: { permissions: all, roles: { highest: { comparePositionTo: () => 1 } } } });
	await admin.executeStatsAdmin(third);
	assert.deepEqual(requests[0].body, { metric: 'messages', threshold: 5, days: 7, permanent: false });

	answers[`PUT /guilds/${G}/roles/${ROLE}`] = { status: 409, msg: 'tooManyRoles' };
	const fourth = fakeInteraction(guild, { group: 'role', sub: 'add', options, member: { permissions: all, roles: { highest: { comparePositionTo: () => 1 } } } });
	await admin.executeStatsAdmin(fourth);
	assert.match(lastText(fourth), /最多 10 个活跃身分组/);
});

test('roles go to who earned them; one somebody already had is left alone', async () => {
	const given = [];
	const taken = [];
	const member = (id, has) => ({
		roles: { cache: new Collection(has ? [[ROLE, {}]] : []), add: async () => given.push(id), remove: async () => taken.push(id) },
	});
	const people = { new: member('new', false), had: member('had', true), over: member('over', true) };
	const guild = fakeGuild();
	guild.members.fetch = async ({ user }) => people[user] ?? Promise.reject(Object.assign(new Error('Unknown Member'), { code: 10007 }));
	fakeRole(guild);
	answers[`GET /guilds/${G}/role-changes`] = [{ roleId: ROLE, add: ['new', 'had', 'left'], remove: ['over', 'gone'] }, { roleId: '5', add: [], remove: [] }];
	await roles.updateRoles(guild);
	assert.deepEqual([given, taken], [['new'], ['over']]);
	assert.deepEqual(requests.find(({ method }) => method === 'POST').body, { granted: ['new'], removed: ['over', 'gone'] });
	assert.ok(requests.some(({ method, path }) => method === 'DELETE' && path === `/guilds/${G}/roles/5`));
});

test('what was given is saved even when Discord refuses the next one', async (t) => {
	t.mock.method(console, 'warn', () => undefined);
	const guild = fakeGuild();
	guild.members.fetch = async ({ user }) => {
		if (user === 'second') throw new Error('Discord is down');
		return { roles: { cache: new Collection(), add: async () => undefined } };
	};
	fakeRole(guild);
	answers[`GET /guilds/${G}/role-changes`] = [{ roleId: ROLE, add: ['first', 'second'], remove: [] }];
	await roles.updateRoles(guild);
	assert.deepEqual(requests.find(({ method }) => method === 'POST').body, { granted: ['first'], removed: [] });
});

test('counters are renamed only when the number changed, and forgotten with their channel', async () => {
	const guild = fakeGuild();
	const channel = guild.channels.cache.get(VOICE_ROOM);
	const renames = [];
	channel.setName = async (name) => {
		renames.push(name);
		channel.name = name;
	};
	answers[`GET /guilds/${G}/overview`] = overview;
	const counter = (channelId, kind, template) => ({ channelId, kind, template, days: 7 });
	const settings = config({ counters: [counter(VOICE_ROOM, 'members', '成员：{count}'), counter('9', 'members', '{count}')] });
	await counters.updateCounters(guild, settings);
	await counters.updateCounters(guild, { ...settings, counters: [settings.counters[0]] });
	await counters.updateCounters(guild, { ...settings, counters: [counter(VOICE_ROOM, 'voice_hours', '{count} h')] });
	assert.deepEqual(renames, ['成员：1,234', '2 h']);
	assert.deepEqual(requests.filter(({ method }) => method === 'DELETE').map(({ path }) => path), [`/guilds/${G}/counters/9`]);
});

test('a counter the admin did not save leaves no channel behind', async () => {
	let deleted = 0;
	const guild = fakeGuild();
	guild.client = { user: { id: 'bot' } };
	guild.channels.create = async (options) => ({ id: VOICE_ROOM, options, delete: async () => deleted++ });
	answers[`PUT /guilds/${G}/counters/${VOICE_ROOM}`] = { status: 409, msg: 'tooManyCounters' };
	const interaction = fakeInteraction(guild, { sub: 'counter', options: { type: 'members' } });
	await admin.executeStatsAdmin(interaction);
	assert.equal(deleted, 1);
	assert.match(lastText(interaction), /最多 10 个计数频道/);
	const bad = fakeInteraction(guild, { sub: 'counter', options: { type: 'members', name: '成员' } });
	await admin.executeStatsAdmin(bad);
	assert.match(lastText(bad), /\{count\}/);
});
