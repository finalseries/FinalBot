// /stats, /stats-admin and the tracking behind them, with a real statistics file.
const { after, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Collection, Events, MessageFlags, PermissionFlagsBits, PermissionsBitField } = require('discord.js');

const G = '100000000000000001';
const TEXT = '200000000000000001';
const HIDDEN = '200000000000000002';
const VOICE_ROOM = '200000000000000003';
const AFK = '200000000000000004';
const ROLE = '400000000000000001';

process.env.TIMEZONE = 'Asia/Taipei';
process.env.WEB_PUBLIC_URL = '';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-stats-'));
const tracker = require('../services/stats/tracker.ts');
const replies = require('../services/stats/replies.ts');
const admin = require('../services/stats/admin.ts');
const counters = require('../services/stats/counters.ts');
const roles = require('../services/stats/roles.ts');
const { getStore } = require('../services/stats/store.ts');
const { setupVoiceHubs } = require('../services/voiceHubs.ts');

after(() => {
	getStore().close();
	fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

const ANN = '300000000000000001';
const HIDDEN_USER = '300000000000000009';
const add = (rows) => getStore().add({ messages: [], voice: [], activities: [], members: [], users: [], channels: [], ...rows });
const now = () => Math.floor(Date.now() / 3600000);
const said = (count, { user = ANN, channel = TEXT, ago = 0 } = {}) => ({ guildId: G, hour: now() - ago, channelId: channel, userId: user, count });

beforeEach((t) => {
	t.mock.method(global, 'setInterval', () => ({ unref: () => undefined }));
	tracker.forget(G);
	getStore().deleteGuild(G);
	getStore().turnOn(G);
	getStore().setPrivate(HIDDEN_USER, false);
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

test('messages are counted without bots, system messages or content', async () => {
	const client = new EventEmitter();
	const guild = fakeGuild();
	client.guilds = { cache: new Collection([[G, guild]]), fetch: async () => guild };
	guild.client = client;
	getStore().setPrivate(HIDDEN_USER, true);
	const { tick } = tracker.startTracking(client);
	await tick();

	const message = (extra) => ({
		guildId: G, inGuild: () => true, content: 'secret words', system: false, webhookId: null,
		author: { id: ANN, bot: false, displayName: 'Ann', displayAvatarURL: () => null },
		member: null, channel: guild.channels.cache.get(TEXT), ...extra,
	});
	client.emit(Events.MessageCreate, message());
	client.emit(Events.MessageCreate, message({ channel: { isThread: () => true, parent: guild.channels.cache.get(TEXT) } }));
	client.emit(Events.MessageCreate, message({ system: true }));
	client.emit(Events.MessageCreate, message({ webhookId: '1' }));
	client.emit(Events.MessageCreate, message({ author: { id: '2', bot: true } }));
	client.emit(Events.MessageCreate, message({ guildId: '999' }));
	client.emit(Events.MessageCreate, message({ author: { id: HIDDEN_USER, bot: false, displayName: 'Hidden', displayAvatarURL: () => null } }));
	await new Promise((resolve) => setImmediate(resolve));
	const privacy = fakeInteraction(guild, { sub: 'privacy', options: { enabled: false } });
	privacy.user = { id: HIDDEN_USER };
	await replies.executeStats(privacy);
	assert.equal(getStore().isPrivate(HIDDEN_USER), false);
	await new Promise((resolve) => setImmediate(resolve));
	await tick();

	assert.equal(getStore().overview(G, 7).messages, 3);
	assert.deepEqual(getStore().top(G, 'message_users', 7, 10), [{ id: ANN, name: 'Ann', avatarUrl: null, value: 2 }]);
	assert.deepEqual(getStore().top(G, 'message_channels', 7, 10), [{ id: TEXT, name: 'general', public: true, value: 3 }]);
	const file = fs.readdirSync(process.env.DATA_DIR).map((name) => fs.readFileSync(path.join(process.env.DATA_DIR, name), 'latin1')).join('');
	assert.ok(file.includes('general'));
	assert.doesNotMatch(file, /secret words|Hidden/);
});

test('a voice room counts for its hub: messages, voice, /stats channel and ignoring', async () => {
	const HUB = '200000000000000005';
	const ROOM = '200000000000000006';
	fs.writeFileSync(path.join(process.env.DATA_DIR, 'voice-hubs.json'), JSON.stringify({ hubs: { [HUB]: G }, rooms: { [ROOM]: G }, roomHubs: { [ROOM]: HUB } }));
	setupVoiceHubs(new EventEmitter());
	const guild = fakeGuild();
	for (const [id, name] of [[HUB, 'hub'], [ROOM, 'room of Ann']]) guild.channels.cache.set(id, { ...guild.channels.cache.get(TEXT), id, name });
	const client = new EventEmitter();
	client.guilds = { cache: new Collection([[G, guild]]), fetch: async () => guild };
	guild.client = client;
	const { tick } = tracker.startTracking(client);
	await tick();

	const room = guild.channels.cache.get(ROOM);
	for (const channel of [room, { isThread: () => true, parent: room }]) {
		client.emit(Events.MessageCreate, {
			guildId: G, inGuild: () => true, system: false, webhookId: null, member: null, channel,
			author: { id: ANN, bot: false, displayName: 'Ann', displayAvatarURL: () => null },
		});
	}
	await new Promise((resolve) => setImmediate(resolve));
	await tick();
	assert.deepEqual(getStore().top(G, 'message_channels', 7, 10), [{ id: HUB, name: 'hub', public: true, value: 2 }]);

	const asked = fakeInteraction(guild, { sub: 'channel', options: { channel: room } });
	await replies.executeStats(asked);
	const embed = asked.sent.at(-1)[1].embeds[0].toJSON();
	assert.equal(embed.title, '#hub 的统计');
	assert.match(embed.fields[0].value, /^2 则/);

	await admin.executeStatsAdmin(fakeInteraction(guild, { group: 'ignore', sub: 'add', options: { channel: room } }));
	assert.deepEqual(getStore().guildConfig(G).ignoredChannels, [HUB]);
	assert.equal(getStore().overview(G, 7).messages, 0);
});

test('a disk that refuses once loses nothing', async (t) => {
	const warn = t.mock.method(console, 'warn', () => undefined);
	const client = new EventEmitter();
	client.guilds = { cache: new Collection() };
	const guild = fakeGuild();
	const { tick } = tracker.startTracking(client);
	await tick();
	const broken = t.mock.method(getStore(), 'add', () => {
		throw new Error('disk full');
	});
	client.emit(Events.MessageCreate, {
		guildId: G, inGuild: () => true, system: false, webhookId: null, member: null, channel: guild.channels.cache.get(TEXT),
		author: { id: ANN, bot: false, displayName: 'Ann', displayAvatarURL: () => null },
	});
	await new Promise((resolve) => setImmediate(resolve));
	await tick();
	assert.match(warn.mock.calls.at(-1).arguments.join(' '), /disk full/);
	broken.mock.restore();
	await tick();
	assert.equal(getStore().overview(G, 7).messages, 1);
});

test('one unavailable guild does not prevent the scheduled write or a later check', async (t) => {
	const client = new EventEmitter();
	const broken = fakeGuild({ id: 'broken' });
	const guild = fakeGuild();
	client.guilds = { cache: new Collection([[broken.id, broken], [G, guild]]), fetch: async () => guild };
	guild.client = client;
	const warn = t.mock.method(console, 'warn', () => undefined);
	const enabled = getStore().isEnabled;
	t.mock.method(getStore(), 'isEnabled', (id) => {
		if (id === broken.id) throw new Error('database unavailable');
		return enabled(id);
	});
	const { tick } = tracker.startTracking(client);
	await tick();
	await new Promise((resolve) => setImmediate(resolve));
	client.emit(Events.MessageCreate, {
		guildId: G, inGuild: () => true, channel: guild.channels.cache.get(TEXT),
		author: { id: ANN, displayName: 'Ann', displayAvatarURL: () => null },
	});
	await tick();
	assert.ok(warn.mock.calls.some((call) => call.arguments.includes('database unavailable')));
	assert.equal(getStore().overview(G, 7).messages, 1);
});

test('the server overview shows the totals and a chart', async () => {
	add({
		messages: [said(100), said(20, { user: '3' })],
		voice: [{ guildId: G, hour: now(), channelId: VOICE_ROOM, userId: '4', state: 0, seconds: 5400 }],
		members: [{ guildId: G, hour: now() - 1, members: 52, online: 20 }, { guildId: G, hour: now(), members: 50, online: 10 }],
	});
	const interaction = fakeInteraction(fakeGuild(), { sub: 'server' });
	await replies.executeStats(interaction);
	const [, payload] = interaction.sent.at(-1);
	const embed = payload.embeds[0].toJSON();
	const fields = Object.fromEntries(embed.fields.map(({ name, value }) => [name, value]));
	assert.deepEqual(fields, { 讯息: '120 则', 语音: '1.5 小时', 活跃的人: '3 人', 成员: '50 人（−2）', 在线: '平均 15\n最多 20' });
	// Without the Presence intent nothing is measured, so nothing is said about it.
	add({ members: [{ guildId: G, hour: now(), idle: 3, dnd: 0 }] });
	const measured = fakeInteraction(fakeGuild(), { sub: 'server' });
	await replies.executeStats(measured);
	assert.equal(measured.sent.at(-1)[1].embeds[0].toJSON().fields.find(({ name }) => name === '状态').value, '平均闲置 3\n平均勿扰 0');
	assert.match(embed.footer.text, /台北标准时间/);
	assert.equal(payload.files.length, 1);
	assert.deepEqual(payload.allowedMentions, { parse: [] });
});

test('a change is only shown when everything compared was counted', () => {
	const long = { since: new Date(Date.now() - 30 * 86400000).toISOString(), days: 14 };
	assert.equal(replies.formatChange(120, 100, long), '\n▲ 20%（比前 14 天）');
	assert.equal(replies.formatChange(50, 100, long), '\n▼ 50%（比前 14 天）');
	assert.equal(replies.formatChange(50, 0, long), '');
	assert.equal(replies.formatChange(120, 100, { since: new Date().toISOString(), days: 14 }), '');
});

test('somebody\'s own page shows their places and channels', async () => {
	add({ messages: [said(5), said(9, { user: '3' })] });
	const interaction = fakeInteraction(fakeGuild(), { sub: 'user' });
	await replies.executeStats(interaction);
	const fields = Object.fromEntries(interaction.sent.at(-1)[1].embeds[0].toJSON().fields.map(({ name, value }) => [name, value]));
	assert.deepEqual(fields, { 讯息: '5 则\n第 2 名', 语音: '0 秒', 最常聊天的频道: `1. <#${TEXT}> · 5 则` });
});

test('only server managers get the link to the web page, and only when there is one', async (t) => {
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
	add({
		messages: [said(9), said(8, { channel: HIDDEN }), said(7, { channel: '1' }), said(6, { channel: '2' })],
		channels: [[TEXT, 'general', true], [HIDDEN, 'staff', false], ['1', 'old-secret', false], ['2', 'old', true]]
			.map(([channelId, name, open]) => ({ guildId: G, channelId, name, public: open })),
	});
	const interaction = fakeInteraction(fakeGuild(), { sub: 'top', options: { type: 'message_channels' } });
	await replies.executeStats(interaction);
	const { description } = interaction.sent.at(-1)[1].embeds[0].toJSON();
	assert.match(description, new RegExp(`1\\. <#${TEXT}> · 9 则\n2\\. （非公开频道） · 8 则\n3\\. （已删除的频道） · 7 则\n4\\. #old（已删除） · 6 则`));
	assert.doesNotMatch(description, /staff|secret/);
});

test('a hidden channel is only answered to whoever may see it, and only to them', async () => {
	const guild = fakeGuild();
	const allowed = fakeInteraction(guild, { sub: 'channel', options: { channel: guild.channels.cache.get(HIDDEN) } });
	await replies.executeStats(allowed);
	assert.equal(allowed.sent[0][1].flags, MessageFlags.Ephemeral);
	assert.ok(allowed.sent.at(-1)[1].embeds);
	const refused = fakeInteraction(guild, { sub: 'channel', options: { channel: { ...guild.channels.cache.get(HIDDEN), permissionsFor: () => none } } });
	await replies.executeStats(refused);
	assert.match(lastText(refused), /看不到这个频道/);
});

test('without statistics /stats says how to turn them on; private people have no page', async () => {
	getStore().setPrivate(HIDDEN_USER, true);
	const hidden = fakeInteraction(fakeGuild(), { sub: 'user', options: { user: { id: HIDDEN_USER, bot: false } } });
	await replies.executeStats(hidden);
	assert.match(lastText(hidden), /隐私模式/);
	getStore().deleteGuild(G);
	const interaction = fakeInteraction(fakeGuild(), { sub: 'server' });
	await replies.executeStats(interaction);
	assert.match(lastText(interaction), /stats-admin on/);
	await admin.executeStatsAdmin(fakeInteraction(fakeGuild(), { sub: 'on' }));
	assert.equal(getStore().isEnabled(G), true);
});

test('/stats privacy is for whoever asks', async () => {
	add({ messages: [said(5)] });
	const interaction = fakeInteraction(fakeGuild(), { sub: 'privacy', options: { enabled: true } });
	await replies.executeStats(interaction);
	assert.equal(interaction.sent[0][1].flags, MessageFlags.Ephemeral);
	assert.match(lastText(interaction), /已开启隐私模式.*非永久/);
	assert.equal(getStore().isPrivate(ANN), true);
	assert.deepEqual(getStore().top(G, 'message_users', 7, 10), []);
	await replies.executeStats(fakeInteraction(fakeGuild(), { sub: 'privacy', options: { enabled: false } }));
	assert.equal(getStore().isPrivate(ANN), false);
});

test('voice settings flip only the bits that were given', async () => {
	const interaction = fakeInteraction(fakeGuild(), { sub: 'voice', options: { afk: true, alone: false } });
	await admin.executeStatsAdmin(interaction);
	assert.match(lastText(interaction), /语音不计入\*\*：独自一人\n/);
	assert.equal(getStore().guildConfig(G).voiceExclude, 4);
});

test('a channel can be ignored and counted again', async () => {
	const ignore = (sub) => admin.executeStatsAdmin(fakeInteraction(fakeGuild(), { group: 'ignore', sub, options: { channel: { id: TEXT } } }));
	await ignore('add');
	await ignore('add');
	assert.deepEqual(getStore().guildConfig(G).ignoredChannels, [TEXT]);
	await ignore('remove');
	assert.deepEqual(getStore().guildConfig(G).ignoredChannels, []);
});

test('deleting everything needs the server name', async () => {
	const wrong = fakeInteraction(fakeGuild(), { sub: 'delete', options: { confirm: 'yes' } });
	await admin.executeStatsAdmin(wrong);
	assert.ok(getStore().guildConfig(G));
	const right = fakeInteraction(fakeGuild(), { sub: 'delete', options: { confirm: 'Test' } });
	await admin.executeStatsAdmin(right);
	assert.equal(getStore().guildConfig(G), null);
});

function fakeRole(guild, extra = {}) {
	const role = {
		id: ROLE, name: 'active', guild, managed: false, editable: true, toString: () => `<@&${ROLE}>`,
		permissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), ...extra,
	};
	guild.roles.cache.set(ROLE, role);
	return role;
}

const rule = { roleId: ROLE, metric: 'messages', threshold: 5, days: 7, permanent: false };

test('a role is refused when it has powers, or outranks whoever asks', async () => {
	const ask = async (guild, above) => {
		const options = { role: { id: ROLE }, type: 'messages', amount: 5 };
		const interaction = fakeInteraction(guild, { group: 'role', sub: 'add', options, member: { permissions: all, roles: { highest: { comparePositionTo: () => above } } } });
		await admin.executeStatsAdmin(interaction);
		return lastText(interaction);
	};
	const powers = fakeGuild();
	fakeRole(powers, { permissions: new PermissionsBitField(PermissionFlagsBits.ManageMessages) });
	assert.match(await ask(powers, 1), /带有管理权限/);
	const guild = fakeGuild();
	fakeRole(guild);
	assert.match(await ask(guild, 0), /你要有/);
	assert.deepEqual(getStore().guildConfig(G).roles, []);

	assert.match(await ask(guild, 1), /已设定/);
	assert.deepEqual(getStore().guildConfig(G).roles, [rule]);
	getStore().removeRole(G, ROLE);
	for (let i = 0; i < 10; i++) getStore().setRole(G, { ...rule, roleId: `r${i}` });
	assert.match(await ask(guild, 1), /最多 10 个活跃身分组/);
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
	getStore().setRole(G, rule);
	getStore().setRole(G, { ...rule, roleId: '5' });
	getStore().saveGrants(G, ROLE, { granted: ['over', 'gone'], removed: [] });
	add({ messages: ['new', 'had', 'left'].map((user) => said(5, { user })) });
	await roles.updateRoles(guild);
	assert.deepEqual([given, taken], [['new'], ['over']]);
	// The role that no longer exists is dropped; who had it already, or left, stays unknown to the bot.
	assert.deepEqual(getStore().roleChanges(G), [{ roleId: ROLE, add: ['had', 'left'], remove: [] }]);
});

test('what was given is saved even when Discord refuses the next one', async (t) => {
	t.mock.method(console, 'warn', () => undefined);
	const guild = fakeGuild();
	guild.members.fetch = async ({ user }) => {
		if (user === 'second') throw new Error('Discord is down');
		return { roles: { cache: new Collection(), add: async () => undefined } };
	};
	fakeRole(guild);
	getStore().setRole(G, rule);
	add({ messages: [said(9, { user: 'first' }), said(5, { user: 'second' })] });
	await roles.updateRoles(guild);
	assert.deepEqual(getStore().roleChanges(G), [{ roleId: ROLE, add: ['second'], remove: [] }]);
});

test('counters are renamed only when the number changed, and forgotten with their channel', async () => {
	const guild = fakeGuild();
	const channel = guild.channels.cache.get(VOICE_ROOM);
	const renames = [];
	channel.setName = async (name) => {
		renames.push(name);
		channel.name = name;
	};
	add({ messages: [said(1840)] });
	const counter = (channelId, kind, template) => getStore().addCounter(G, { channelId, kind, template, days: 7 });
	const update = () => counters.updateCounters(guild, getStore().guildConfig(G));
	counter(VOICE_ROOM, 'members', '成员：{count}');
	counter('9', 'members', '{count}');
	await update();
	assert.deepEqual(getStore().guildConfig(G).counters.map(({ channelId }) => channelId), [VOICE_ROOM]);
	await update();
	getStore().removeCounter(VOICE_ROOM);
	counter(VOICE_ROOM, 'messages', '{count} 则');
	await update();
	assert.deepEqual(renames, ['成员：1,234', '1,840 则']);
});

test('a counter that was not saved leaves no channel behind', async () => {
	let deleted = 0;
	const guild = fakeGuild();
	guild.client = { user: { id: 'bot' } };
	guild.channels.create = async (options) => ({ id: VOICE_ROOM, options, delete: async () => deleted++ });
	for (let i = 0; i < 10; i++) getStore().addCounter(G, { channelId: `c${i}`, kind: 'members', template: '{count}', days: 7 });
	const interaction = fakeInteraction(guild, { sub: 'counter', options: { type: 'members' } });
	await admin.executeStatsAdmin(interaction);
	assert.equal(deleted, 1);
	assert.match(lastText(interaction), /最多 10 个计数频道/);
	const bad = fakeInteraction(guild, { sub: 'counter', options: { type: 'members', name: '成员' } });
	await admin.executeStatsAdmin(bad);
	assert.match(lastText(bad), /\{count\}/);
});
