const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createCollector, VOICE, PRIVATE_USER } = require('../services/stats/collector.ts');
const { drawDailyChart, scaleFor, formatTick } = require('../services/stats/chart.ts');

const MINUTE = 60 * 1000;
const START = Date.parse('2026-12-24T04:58:00Z');

const HOUR = Math.floor(START / (60 * MINUTE));

function setup(save) {
	const sent = [];
	const clock = { at: START };
	const collector = createCollector({ now: () => clock.at, save: save ?? ((batch) => sent.push(structuredClone(batch))) });
	return { collector, sent, clock };
}

test('messages add up per person, channel and hour', () => {
	const { collector, sent, clock } = setup();
	collector.message('g', 'c', 'ann');
	collector.message('g', 'c', 'ann');
	collector.message('g', 'c', 'bob');
	clock.at += 5 * MINUTE;
	collector.message('g', 'c', 'ann');
	collector.flush();
	const row = (hour, userId, count) => ({ guildId: 'g', hour, channelId: 'c', userId, count });
	assert.deepEqual(sent.map(({ messages }) => messages), [[row(HOUR, 'ann', 2), row(HOUR, 'bob', 1), row(HOUR + 1, 'ann', 1)]]);
	collector.flush();
	assert.equal(sent.length, 1);
});

test('voice time goes to the state somebody was in, split at the hour', () => {
	const { collector, sent, clock } = setup();
	const ann = (state) => [{ userId: 'ann', channelId: 'v', state }];
	collector.voiceNow('g', ann(0));
	clock.at += 3 * MINUTE;
	collector.voiceNow('g', ann(VOICE.muted));
	clock.at += MINUTE;
	collector.voiceNow('g', []);
	clock.at += MINUTE;
	collector.voiceNow('g', []);
	collector.flush();
	assert.deepEqual(sent[0].voice.map(({ hour, state, seconds }) => [hour - HOUR, state, seconds]), [[0, 0, 120], [1, 0, 60], [1, VOICE.muted, 60]]);
	assert.ok(sent[0].voice.every((row) => !('ms' in row)));
});

test('a long silence (the computer slept) is not counted as voice time', () => {
	const { collector, sent, clock } = setup();
	const present = [{ userId: 'ann', channelId: 'v', state: 0 }];
	collector.voiceNow('g', present);
	clock.at += 60 * MINUTE;
	collector.voiceNow('g', present);
	clock.at += MINUTE;
	collector.voiceNow('g', present);
	collector.flush();
	assert.deepEqual(sent[0].voice.map(({ seconds }) => seconds), [60]);
});

test('what could not be stored stays and keeps adding up', () => {
	const tries = [];
	let full = true;
	const { collector } = setup((batch) => {
		tries.push(structuredClone(batch));
		if (full) throw new Error('disk full');
	});
	collector.message('g', 'c', 'ann');
	assert.throws(() => collector.flush(), /disk full/);
	collector.message('g', 'c', 'ann');
	full = false;
	collector.flush();
	collector.flush();
	assert.deepEqual(tries.map(({ messages }) => messages[0].count), [1, 2]);
});

test('the last name counts, member readings overwrite and moves add up', () => {
	const { collector, sent } = setup();
	collector.user('g', 'ann', 'Ann', null);
	collector.user('g', 'ann', 'Anna', null);
	collector.channel('g', 'c', 'general', true);
	collector.members('g', { members: 5, online: 2 });
	collector.members('g', { joins: 1 });
	collector.members('g', { members: 6, online: 1, joins: 1 });
	collector.flush();
	assert.deepEqual(sent[0].users, [{ guildId: 'g', userId: 'ann', name: 'Anna', avatarUrl: null }]);
	assert.deepEqual(sent[0].channels, [{ guildId: 'g', channelId: 'c', name: 'general', public: true }]);
	assert.deepEqual(sent[0].members, [{ guildId: 'g', hour: HOUR, members: 6, online: 1, joins: 2 }]);
});

test('a server that switched off is forgotten at once', () => {
	const { collector, sent } = setup();
	collector.message('g', 'c', 'ann');
	collector.message('other', 'c', 'ann');
	collector.forget('g');
	collector.flush();
	assert.deepEqual(sent[0].messages.map(({ guildId }) => guildId), ['other']);
});

test('the chart is a valid PNG with a bar per day', () => {
	const days = Array.from({ length: 14 }, (_, i) => ({ date: `2026-12-${String(i + 11).padStart(2, '0')}`, messages: i ? 10 : 0, voiceSeconds: 3600 }));
	const png = drawDailyChart(days);
	assert.equal(png.subarray(1, 4).toString(), 'PNG');
	assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1000, 500]);
	const length = png.readUInt32BE(png.indexOf('IDAT') - 4);
	const lines = zlib.inflateSync(png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IDAT') + 4 + length));
	assert.equal(lines.length, 1001 * 500);
	const bars = (y, color) => {
		const line = lines.subarray(1001 * y, 1001 * (y + 1));
		return line.filter((pixel, x) => pixel === color && line[x - 1] !== color).length;
	};
	assert.equal(bars(190, 3), 13);
	assert.equal(bars(440, 4), 14);
	for (const empty of [days.map((day) => ({ ...day, messages: 0, voiceSeconds: 0 })), days.slice(0, 1)]) assert.ok(drawDailyChart(empty).length);
});

test('the scale ends on a round number at or above the highest value', () => {
	assert.deepEqual(scaleFor(1840), { step: 1000, top: 2000 });
	assert.deepEqual(scaleFor(7), { step: 5, top: 10 });
	assert.deepEqual(scaleFor(0, 1), { step: 1, top: 1 });
	assert.deepEqual([0, 0.5, 500, 1500, 2e6].map(formatTick), ['0', '0.5', '500', '1.5K', '2M']);
});

test('ending privacy splits ongoing voice time across guilds without losing the session', () => {
	const { collector, sent, clock } = setup();
	const present = ['u', 'other'].map((userId) => ({ channelId: 'c', userId, state: 0 }));
	for (const guild of ['a', 'b']) collector.voiceNow(guild, present);
	clock.at += 15000;
	collector.flushBeforePublic('u');
	clock.at += 30000;
	for (const guild of ['a', 'b']) collector.voiceNow(guild, []);
	collector.flush();
	assert.equal(sent.length, 1);
	for (const guild of ['a', 'b']) {
		const rows = sent[0].voice.filter(({ guildId }) => guildId === guild);
		assert.deepEqual(rows.map(({ userId, seconds }) => [userId, seconds]), [[PRIVATE_USER, 15], ['u', 30], ['other', 45]]);
	}
});

test('privacy changes cannot turn a stale voice roster into a new reading', () => {
	const { collector, sent, clock } = setup();
	collector.voiceNow('a', [{ channelId: 'c', userId: 'u', state: 0 }]);
	collector.voiceNow('b', [{ channelId: 'c', userId: 'other', state: 0 }]);
	clock.at += 4 * MINUTE;
	collector.flushBeforePublic('u');
	clock.at += 4 * MINUTE;
	for (const guild of ['a', 'b']) collector.voiceNow(guild, []);
	collector.flush();
	assert.deepEqual(sent, []);
});
