const { test } = require('node:test');
const assert = require('node:assert/strict');
const { StatementSync } = require('node:sqlite');
const { createStore } = require('../services/stats/store.ts');
const { VOICE } = require('../services/stats/collector.ts');
const { HOUR_MS, hourOf } = require('../services/stats/time.ts');

// 00:30 in Taipei.
const now = Date.parse('2026-12-24T16:30:00Z');
const hour = hourOf(now);
const guildId = 'guild';
const channelId = 'public';

function setup(t, clock = () => now) {
	const store = createStore(':memory:', { now: clock, timeZone: 'Asia/Taipei' });
	t.after(() => store.close());
	store.turnOn(guildId);
	const role = (roleId, threshold, days = 1, metric = 'messages', permanent = false) =>
		store.setRole(guildId, { roleId, threshold, days, metric, permanent });
	const add = (messages, calls = []) =>
		store.add({ messages, voice: calls, users: [], channels: [], activities: [], members: [] });
	return { store, role, add };
}

function message(userId, count, offset = 0, channel = channelId) {
	return { guildId, channelId: channel, hour: hour + offset, userId, count };
}

function voice(userId, seconds, state = 0) {
	return { guildId, channelId, hour, userId, seconds, state };
}

test('interleaved roles share one ranking per metric and period and keep their own grants', (t) => {
	const { store, role, add } = setup(t);
	role('a', 5);
	role('b', 2, 1, 'voice_minutes');
	role('c', 3);
	role('d', 5, 2);
	role('e', 1, 1, 'voice_minutes', true);
	store.ignore(guildId, { channels: ['ignored'] });
	add(
		[
			message('z', 5),
			message('y', 3),
			message('x', 3),
			message('x', 2, -1),
			message('p', 8),
			message('y', 9, 0, 'ignored'),
			message('future', 9, 1),
		],
		[voice('v', 120), voice('w', 119), voice('w', 60, VOICE.afk), voice('p', 180)],
	);
	store.setPrivate('p', true);
	store.saveGrants(guildId, 'a', { granted: ['y', 'x', 'z'], removed: [] });
	store.saveGrants(guildId, 'c', { granted: ['gone'], removed: [] });
	store.saveGrants(guildId, 'e', { granted: ['gone', 'v'], removed: [] });

	const all = t.mock.method(StatementSync.prototype, 'all');
	assert.deepEqual(store.roleChanges(guildId), [
		{ roleId: 'a', add: [], remove: ['x', 'y'] },
		{ roleId: 'b', add: ['v'], remove: [] },
		{ roleId: 'c', add: ['z', 'x', 'y'], remove: ['gone'] },
		{ roleId: 'd', add: ['x', 'z'], remove: [] },
		{ roleId: 'e', add: ['w'], remove: [] },
	]);
	const rankings = all.mock.calls.filter((call) =>
		call.this.sourceSQL.includes('GROUP BY user_id'),
	);
	assert.equal(rankings.length, 3);
});

test('role rankings use the current hour of each rule and never survive a call', (t) => {
	const times = [];
	const { store, role, add } = setup(t, () => times.shift() ?? now);
	role('a', 5);
	role('b', 5);
	add([message('x', 5, 1)]);
	assert.deepEqual(store.roleChanges(guildId), [
		{ roleId: 'a', add: [], remove: [] },
		{ roleId: 'b', add: [], remove: [] },
	]);
	add([message('y', 6)]);
	times.push(now, now + HOUR_MS);
	assert.deepEqual(store.roleChanges(guildId), [
		{ roleId: 'a', add: ['y'], remove: [] },
		{ roleId: 'b', add: ['y', 'x'], remove: [] },
	]);
});
