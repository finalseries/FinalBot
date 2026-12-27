// What is stored and read back: one SQLite file, here in memory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createStore, LimitError } = require('../services/stats/store.ts');
const { VOICE } = require('../services/stats/collector.ts');
const { createCalendar, hourOf, pickTimezone } = require('../services/stats/time.ts');

const G = '100000000000000001';
const TEXT = '200000000000000001';
const LOUNGE = '200000000000000002';
const ANN = '300000000000000001';
const BOB = '300000000000000002';
const ROLE = '400000000000000001';
// Thursday 12:30 in Taipei.
const NOW = Date.parse('2026-12-24T04:30:00Z');
const DAY = 24 * 60 * 60 * 1000;

const hour = (hoursAgo = 0) => hourOf(NOW) - hoursAgo;
const message = (count = 1, { user = ANN, channel = TEXT, ago = 0, guild = G } = {}) => ({ guildId: guild, hour: hour(ago), channelId: channel, userId: user, count });
const voice = (seconds, { user = ANN, state = 0, ago = 0 } = {}) => ({ guildId: G, hour: hour(ago), channelId: LOUNGE, userId: user, state, seconds });

function open(t, options = {}) {
	const clock = { at: NOW };
	const store = createStore(':memory:', { now: () => clock.at, timeZone: 'Asia/Taipei', ...options });
	t.after(() => store.close());
	const add = (rows) => store.add({ messages: [], voice: [], activities: [], members: [], users: [], channels: [], ...rows });
	store.turnOn(G);
	return { store, add, clock };
}

test('counts add up, only for servers that turned statistics on', (t) => {
	const { store, add } = open(t);
	add({ messages: [message(2), message(5, { guild: 'other' })] });
	add({ messages: [message(1), message(4, { user: BOB })] });
	const result = store.overview(G, 7);
	assert.deepEqual([result.messages, result.activeUsers], [7, 2]);
	assert.throws(() => store.overview('other', 7), /not turned on/);
	store.turnOff(G);
	add({ messages: [message(50)] });
	assert.equal(store.overview(G, 7).messages, 7);
	assert.deepEqual(store.enabledGuilds(), []);
	store.turnOn(G);
	assert.deepEqual([store.enabledGuilds(), store.overview(G, 7).messages], [[G], 7]);
});

test('days are local days, compared with the stretch before', (t) => {
	const { store, add } = open(t);
	// 12 hours ago it was 00:30 the same day in Taipei, 13 hours ago 23:30 the day before.
	add({ messages: [message(1), message(2, { ago: 12 }), message(4, { ago: 13 }), message(8, { ago: 48 })] });
	const result = store.overview(G, 2);
	assert.deepEqual(result.daily, [{ date: '2026-12-23', messages: 4, voiceSeconds: 0 }, { date: '2026-12-24', messages: 3, voiceSeconds: 0 }]);
	assert.equal(result.previous.messages, 8);
	const london = createCalendar('Europe/London');
	assert.equal(london.local(hour(4)).date, '2026-12-24');
	assert.equal(london.local(hour(5)).date, '2026-12-23');
});

test('days with 23 and 25 hours are whole days', () => {
	const london = createCalendar('Europe/London');
	const length = (date) => {
		const next = Date.parse(`${date}T12:00:00Z`) + DAY;
		return london.lastDays(1, next).start - london.lastDays(1, next - DAY).start;
	};
	assert.deepEqual([length('2026-03-29'), length('2026-06-01'), length('2026-10-25')], [23, 24, 25]);
	for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata', 'America/St_Johns']) {
		const calendar = createCalendar(zone);
		const { dates, start } = calendar.lastDays(3, NOW);
		assert.equal(dates.length, 3, zone);
		assert.deepEqual([calendar.local(start).date, calendar.local(start - 1).date < dates[0], calendar.local(hourOf(NOW)).date], [dates[0], true, dates[2]], zone);
	}
});

test('channel totals and rankings agree across sparse and busy periods over both London clock changes', (t) => {
	for (const [midnight, hours] of [['2026-03-29T00:00Z', 23], ['2026-10-24T23:00Z', 25]]) {
		const start = hourOf(Date.parse(midnight));
		const { store, add } = open(t, { timeZone: 'Europe/London', now: () => (start + hours) * 3600000 });
		const scope = { channelId: TEXT };
		const row = (offset, userId = ANN, channelId = TEXT) => ({ guildId: G, hour: start + offset, channelId, userId });
		// Both preceding days have 24 hours. Compare through the midnight hour of the second day.
		const rows = [row(-49), row(-48), row(-24), row(-23), row(-1), row(0), row(hours - 1, BOB), row(hours), row(hours + 1)];
		add({
			messages: rows.map((at) => ({ ...at, count: 1 })),
			voice: [...rows.map((at) => ({ ...at, seconds: 10, state: 0 })), { ...row(0), seconds: 100, state: VOICE.muted }],
		});
		store.setPrivate(BOB, true);
		store.ignore(G, { voice: VOICE.muted, channels: [LOUNGE] });
		const read = () => [
			store.overview(G, 2, scope),
			store.top(G, 'message_users', 2, 5, scope),
			store.top(G, 'voice_users', 2, 5, scope),
		];
		const sparse = read();
		// Other channels make both periods dense without changing this channel's results.
		const other = [-48, 0].flatMap((offset) => Array.from({ length: 250 }, (_, i) => row(offset, i ? 'other' : ANN, `other-${i}`)));
		add({
			messages: other.map((at) => ({ ...at, count: 1 })),
			voice: other.map((at) => ({ ...at, seconds: 1, state: 0 })),
		});
		const busy = read();
		assert.deepEqual(busy, sparse);
		const [result, talkers, speakers] = busy;
		assert.deepEqual(result.daily.map(({ messages, voiceSeconds }) => [messages, voiceSeconds]), [[2, 20], [1, 10]]);
		assert.deepEqual(result.previous, { messages: 2, voiceSeconds: 20 });
		assert.equal(result.activeUsers, 1);
		assert.deepEqual(talkers, [{ id: ANN, name: null, avatarUrl: null, value: 2 }]);
		assert.deepEqual(speakers, [{ id: ANN, name: null, avatarUrl: null, value: 20 }]);
		const person = store.overview(G, 2, { ...scope, userId: ANN });
		assert.deepEqual([person.messages, person.voiceSeconds], [2, 20]);
		assert.deepEqual(person.ranks, { messages: 1, voice: 1 });
		store.ignore(G, { channels: [TEXT] });
		const [ignored, messages, voiceUsers] = read();
		assert.deepEqual([ignored.messages, ignored.voiceSeconds, messages, voiceUsers], [0, 0, [], []]);
		assert.deepEqual(ignored.previous, { messages: 0, voiceSeconds: 0 });
	}
});

test('previous totals use the first and last local hours on both clock changes', (t) => {
	const { store, add, clock } = open(t, { timeZone: 'Europe/London' });
	for (const [today, start, end] of [
		['2026-03-30T11:30Z', '2026-03-29T00:00Z', '2026-03-29T12:00Z'],
		['2026-10-26T12:30Z', '2026-10-24T23:00Z', '2026-10-25T13:00Z'],
	]) {
		clock.at = Date.parse(today);
		const first = hourOf(Date.parse(start));
		const after = hourOf(Date.parse(end));
		const hours = [first - 1, first, after - 1, after];
		add({
			messages: hours.map((at, i) => ({ ...message(2 ** i), hour: at })),
			voice: hours.map((at, i) => ({ ...voice(10 * 2 ** i), hour: at })),
		});
		assert.deepEqual(store.overview(G, 1).previous, { messages: 6, voiceSeconds: 60 }, today);
	}
});

test('a time zone nobody knows falls back, with a warning', (t) => {
	const warn = t.mock.method(console, 'warn', () => undefined);
	assert.equal(pickTimezone('Mars/Base'), 'Asia/Taipei');
	assert.equal(warn.mock.callCount(), 1);
	assert.equal(pickTimezone('Europe/London'), 'Europe/London');
	assert.equal(pickTimezone(''), 'Asia/Taipei');
	assert.equal(createCalendar('Asia/Taipei').name, '台北标准时间');
});

test('the heatmap has a row per weekday and a column per hour', (t) => {
	const { store, add } = open(t);
	add({ messages: [message(2), message(3, { ago: 13 }), message(4, { ago: 168 })], voice: [voice(60), voice(9, { state: VOICE.afk })] });
	const grid = store.heatmap(G, 14);
	assert.deepEqual([grid.messages[3][12], grid.messages[2][23]], [6, 3]);
	assert.equal(grid.messages.flat().reduce((a, b) => a + b), 9);
	assert.deepEqual([grid.messages.length, grid.messages[0].length, grid.voiceSeconds[3][12]], [7, 24, 60]);
});

test('what is ignored can change later', (t) => {
	const { store, add } = open(t);
	add({ messages: [message(1), message(9, { channel: 'secret' })], voice: [voice(100), voice(20, { state: VOICE.afk }), voice(3, { state: VOICE.muted | VOICE.alone })] });
	assert.equal(store.overview(G, 7).voiceSeconds, 103);
	store.ignore(G, { voice: VOICE.alone, channels: ['secret', 'secret'] });
	const result = store.overview(G, 7);
	assert.deepEqual([result.voiceSeconds, result.messages], [120, 1]);
	assert.deepEqual(store.top(G, 'message_channels', 7, 10).map(({ id }) => id), [TEXT]);
	assert.deepEqual(store.guildConfig(G).ignoredChannels, ['secret']);
});

test('rankings carry names, and places', (t) => {
	const { store, add } = open(t);
	add({
		messages: [message(5), message(7, { user: BOB })],
		activities: [{ guildId: G, hour: hour(), name: 'Dota 2', seconds: 90 }],
		users: [{ guildId: G, userId: BOB, name: 'Bob', avatarUrl: null }],
		channels: [{ guildId: G, channelId: TEXT, name: 'general', public: true }],
	});
	assert.deepEqual(store.top(G, 'message_users', 7, 10), [{ id: BOB, name: 'Bob', avatarUrl: null, value: 7 }, { id: ANN, name: null, avatarUrl: null, value: 5 }]);
	assert.deepEqual(store.top(G, 'message_users', 7, 1).map(({ id }) => id), [BOB]);
	assert.deepEqual(store.top(G, 'message_channels', 7, 10), [{ id: TEXT, name: 'general', public: true, value: 12 }]);
	assert.deepEqual(store.top(G, 'activities', 7, 10).map((row) => ({ ...row })), [{ id: null, name: 'Dota 2', value: 90 }]);
	assert.deepEqual(store.overview(G, 7, { userId: ANN }).ranks, { messages: 2, voice: null });
	assert.equal(store.overview(G, 7, { userId: BOB }).ranks.messages, 1);
	assert.equal(store.overview(G, 7, { channelId: LOUNGE }).messages, 0);
	assert.equal(store.overview(G, 7).ranks, null);
});

test('a user rank compares only people in the requested channel', (t) => {
	const { store, add } = open(t);
	add({
		messages: [message(3), message(2, { user: BOB }), message(8, { user: BOB, channel: LOUNGE })],
		voice: [voice(10), voice(12, { user: BOB }), { ...voice(30), channelId: TEXT }],
	});
	assert.deepEqual(store.overview(G, 7, { userId: ANN }).ranks, { messages: 2, voice: 1 });
	assert.equal(store.overview(G, 7, { userId: ANN, channelId: TEXT }).ranks.messages, 1);
	assert.equal(store.overview(G, 7, { userId: ANN, channelId: LOUNGE }).ranks.voice, 2);
});

test('member readings keep the last size of the hour and add up who came and went', (t) => {
	const { store, add } = open(t);
	const at = { guildId: G, hour: hour() };
	add({ members: [{ guildId: G, hour: hour(3), members: 10, online: 2 }] });
	add({ members: [{ ...at, members: 11, online: 4, joins: 1 }] });
	add({ members: [{ ...at, joins: 2 }] });
	assert.deepEqual(store.overview(G, 7).members, { count: 11, change: 1, onlineAverage: 3, onlinePeak: 4, joins: 3, leaves: null });
});

test('private people stay in the totals only', (t) => {
	const { store, add } = open(t);
	const rows = { messages: [message(5), message(1, { user: BOB })], voice: [voice(30)], users: [{ guildId: G, userId: ANN, name: 'Ann', avatarUrl: null }] };
	add(rows);
	store.setPrivate(ANN, true);
	add(rows);
	store.setPrivate(ANN, true);
	const result = store.overview(G, 7);
	assert.deepEqual([result.messages, result.voiceSeconds, result.activeUsers], [12, 60, 1]);
	assert.deepEqual(store.top(G, 'message_users', 7, 10).map(({ id }) => id), [BOB]);
	assert.equal(store.overview(G, 7, { userId: ANN }).messages, 0);
	assert.equal(store.isPrivate(ANN), true);
	store.setPrivate(ANN, false);
	assert.equal(store.isPrivate(ANN), false);
	add({ messages: rows.messages });
	assert.deepEqual(store.top(G, 'message_users', 7, 10).map(({ id, name, value }) => [id, name, value]), [[ANN, null, 5], [BOB, null, 3]]);
});

test('roles are only taken back from people the bot gave them to', (t) => {
	const { store, add, clock } = open(t);
	const rule = { roleId: ROLE, metric: 'messages', threshold: 5, days: 7, permanent: false };
	store.setRole(G, rule);
	add({ messages: [message(5), message(4, { user: BOB })] });
	assert.deepEqual(store.roleChanges(G), [{ roleId: ROLE, add: [ANN], remove: [] }]);
	store.saveGrants(G, ROLE, { granted: [ANN], removed: [] });
	store.saveGrants(G, ROLE, { granted: [ANN], removed: [] });
	assert.deepEqual(store.roleChanges(G), [{ roleId: ROLE, add: [], remove: [] }]);
	clock.at = NOW + 8 * DAY;
	assert.deepEqual(store.roleChanges(G), [{ roleId: ROLE, add: [], remove: [ANN] }]);
	store.setRole(G, { ...rule, permanent: true });
	assert.deepEqual(store.roleChanges(G), [{ roleId: ROLE, add: [], remove: [] }]);
	clock.at = NOW;
	store.setRole(G, { ...rule, metric: 'voice_minutes', threshold: 2 });
	add({ voice: [voice(120, { user: BOB }), voice(119)] });
	assert.deepEqual(store.roleChanges(G), [{ roleId: ROLE, add: [BOB], remove: [ANN] }]);
	store.removeRole(G, ROLE);
	store.saveGrants(G, ROLE, { granted: [BOB], removed: [] });
	store.setRole(G, { ...rule, threshold: 1000 });
	assert.deepEqual(store.roleChanges(G), [{ roleId: ROLE, add: [], remove: [] }]);
});

test('a server has at most ten counters and ten roles', (t) => {
	const { store } = open(t);
	const counter = (channelId) => ({ channelId, kind: 'members', template: '{count}', days: 7 });
	const role = (roleId) => ({ roleId, metric: 'messages', threshold: 1, days: 7, permanent: false });
	for (let i = 0; i < 10; i++) {
		store.addCounter(G, counter(`c${i}`));
		store.setRole(G, role(`r${i}`));
	}
	assert.throws(() => store.addCounter(G, counter('one more')), LimitError);
	assert.throws(() => store.setRole(G, role('one more')), LimitError);
	store.setRole(G, { ...role('r3'), threshold: 9 });
	store.removeCounter('c0');
	store.addCounter(G, counter('one more'));
	const config = store.guildConfig(G);
	assert.deepEqual([config.counters.length, config.roles.length, config.roles.find(({ roleId }) => roleId === 'r3').threshold], [10, 10, 9]);
});

test('deleting forgets everything of that server and nothing of another', (t) => {
	const { store, add } = open(t);
	store.turnOn('2');
	add({ messages: [message(3), message(4, { guild: '2' })], voice: [voice(5)] });
	store.deleteGuild(G);
	assert.equal(store.guildConfig(G), null);
	assert.equal(store.overview('2', 7).messages, 4);
	store.turnOn(G);
	assert.deepEqual([store.overview(G, 7).messages, store.overview(G, 7).voiceSeconds], [0, 0]);
});

test('a write that fails halfway leaves nothing behind', (t) => {
	const { store, add } = open(t);
	assert.throws(() => add({ messages: [message(3)], users: [{ guildId: G, userId: ANN, name: null, avatarUrl: null }] }));
	assert.equal(store.overview(G, 7).messages, 0);
	add({ messages: [message(1)] });
	assert.equal(store.overview(G, 7).messages, 1);
});

test('the file is kept, shared by two processes, and never opened by an older version', (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-stats-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const file = path.join(dir, 'new', 'stats.db');
	const options = { now: () => NOW, timeZone: 'Asia/Taipei' };
	const bot = createStore(file, options);
	const { execFileSync } = require('node:child_process');
	bot.turnOn(G);
	bot.add({ messages: [message(3)], voice: [], activities: [], members: [], users: [], channels: [] });
	const result = execFileSync(process.execPath, ['-e', `
		const { createStore } = require(process.argv[1]);
		const web = createStore(process.argv[2], { now: () => ${NOW}, timeZone: 'Asia/Taipei' });
		console.log(web.overview('${G}', 7).messages);
		web.close();
	`, require.resolve('../services/stats/store.ts'), file], { encoding: 'utf8' });
	assert.equal(result.trim(), '3');
	bot.close();
	const again = createStore(file, options);
	assert.equal(again.overview(G, 7).messages, 3);
	again.close();
	// A file from before API keys gets them, and keeps what it had.
	const before = new DatabaseSync(file);
	before.exec('DROP TABLE api_key; PRAGMA user_version = 1');
	before.close();
	const upgraded = createStore(file, options);
	assert.equal(upgraded.addApiKey(G, { key: 'k', name: 'site', createdBy: ANN }), true);
	assert.deepEqual([upgraded.apiKeyGuild('k'), upgraded.overview(G, 7).messages], [G, 3]);
	upgraded.close();
	const db = new DatabaseSync(file);
	db.exec('PRAGMA user_version = 99');
	db.close();
	assert.throws(() => createStore(file, options), /newer version/);
});
