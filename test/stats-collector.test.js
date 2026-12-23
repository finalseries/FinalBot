const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createCollector, VOICE } = require('../services/stats/collector.ts');
const { drawDailyChart, scaleFor, formatTick } = require('../services/stats/chart.ts');

const MINUTE = 60 * 1000;
const START = Date.parse('2026-12-24T04:58:00Z');

function setup(send) {
	const sent = [];
	const warnings = [];
	const clock = { at: START };
	const collector = createCollector({
		now: () => clock.at,
		send: send ?? (async (batch) => sent.push(structuredClone(batch))),
		log: { warn: (...args) => warnings.push(args.join(' ')) },
	});
	return { collector, sent, clock, warnings };
}

test('messages add up per person, channel and hour', async () => {
	const { collector, sent, clock } = setup();
	collector.message('g', 'c', 'ann');
	collector.message('g', 'c', 'ann');
	collector.message('g', 'c', 'bob');
	clock.at += 5 * MINUTE;
	collector.message('g', 'c', 'ann');
	await collector.flush();
	const row = (hour, userId, count) => ({ guildId: 'g', hour: `2026-12-24T${hour}:00:00.000Z`, channelId: 'c', userId, count });
	assert.deepEqual(sent.map(({ messages }) => messages), [[row('04', 'ann', 2), row('04', 'bob', 1), row('05', 'ann', 1)]]);
	await collector.flush();
	assert.equal(sent.length, 1);
});

test('voice time goes to the state somebody was in, split at the hour', async () => {
	const { collector, sent, clock } = setup();
	const ann = (state) => [{ userId: 'ann', channelId: 'v', state }];
	collector.voiceNow('g', ann(0));
	clock.at += 3 * MINUTE;
	collector.voiceNow('g', ann(VOICE.muted));
	clock.at += MINUTE;
	collector.voiceNow('g', []);
	clock.at += MINUTE;
	collector.voiceNow('g', []);
	await collector.flush();
	assert.deepEqual(sent[0].voice.map(({ hour, state, seconds }) => [hour.slice(11, 13), state, seconds]), [['04', 0, 120], ['05', 0, 60], ['05', VOICE.muted, 60]]);
	assert.ok(sent[0].voice.every((row) => !('ms' in row)));
});

test('a long silence (the computer slept) is not counted as voice time', async () => {
	const { collector, sent, clock } = setup();
	const present = [{ userId: 'ann', channelId: 'v', state: 0 }];
	collector.voiceNow('g', present);
	clock.at += 60 * MINUTE;
	collector.voiceNow('g', present);
	clock.at += MINUTE;
	collector.voiceNow('g', present);
	await collector.flush();
	assert.deepEqual(sent[0].voice.map(({ seconds }) => seconds), [60]);
});

test('a failed report is sent again unchanged; meanwhile everything keeps adding up', async () => {
	const tries = [];
	let down = true;
	const { collector, warnings } = setup(async (batch) => {
		tries.push(structuredClone(batch));
		if (down) throw new Error('unreachable');
	});
	collector.message('g', 'c', 'ann');
	await collector.flush();
	collector.message('g', 'c', 'ann');
	collector.message('g', 'c', 'ann');
	await collector.flush();
	down = false;
	await collector.flush();
	await collector.flush();
	assert.deepEqual(tries.map(({ messages }) => messages[0].count), [1, 1, 1, 2]);
	assert.equal(new Set(tries.slice(0, 3).map(({ batchId }) => batchId)).size, 1);
	assert.notEqual(tries[3].batchId, tries[0].batchId);
	assert.equal(warnings.length, 2);
});

test('a refused report is dropped, so it cannot block the next ones', async () => {
	const tries = [];
	const { collector } = setup(async (batch) => {
		tries.push(batch);
		if (tries.length === 1) throw Object.assign(new Error('no'), { status: 422 });
	});
	collector.message('g', 'c', 'ann');
	await collector.flush();
	collector.message('g', 'c', 'bob');
	await collector.flush();
	assert.deepEqual(tries.map(({ messages }) => messages[0].userId), ['ann', 'bob']);
});

test('no list is longer than the admin accepts', async () => {
	const { collector, sent } = setup();
	for (let i = 0; i < 2300; i++) collector.message('g', 'c', `u${i}`);
	await collector.flush();
	assert.deepEqual(sent.map(({ messages }) => messages.length), [1000, 1000, 300]);
});

test('names are sent when they change, member readings overwrite and moves add up', async () => {
	const { collector, sent } = setup();
	collector.user('g', 'ann', 'Ann', null);
	collector.channel('g', 'c', 'general', true);
	collector.members('g', { members: 5, online: 2 });
	collector.members('g', { joins: 1 });
	collector.members('g', { members: 6, online: 1, joins: 1 });
	await collector.flush();
	collector.user('g', 'ann', 'Ann', null);
	collector.user('g', 'ann', 'Anna', null);
	await collector.flush();
	assert.deepEqual(sent[0].users, [{ guildId: 'g', userId: 'ann', name: 'Ann', avatarUrl: null }]);
	assert.deepEqual(sent[0].channels, [{ guildId: 'g', channelId: 'c', name: 'general', public: true }]);
	assert.deepEqual(sent[0].members, [{ guildId: 'g', hour: '2026-12-24T04:00:00.000Z', members: 6, online: 1, joins: 2 }]);
	assert.deepEqual(sent[1].users.map(({ name }) => name), ['Anna']);
	collector.message('g', 'c', 'ann');
	collector.message('other', 'c', 'ann');
	collector.forget('g');
	collector.user('g', 'ann', 'Anna', null);
	await collector.flush();
	assert.deepEqual(sent[2].messages.map(({ guildId }) => guildId), ['other']);
	assert.equal(sent[2].users.length, 1);
});

test('the chart is a valid PNG with a bar per day', () => {
	const days = Array.from({ length: 14 }, (_, i) => ({ date: `2026-12-${String(i + 11).padStart(2, '0')}`, messages: i ? 10 : 0, voiceSeconds: 3600 }));
	const png = drawDailyChart(days);
	assert.equal(png.subarray(1, 4).toString(), 'PNG');
	assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1000, 500]);
	const length = png.readUInt32BE(png.indexOf('IDAT') - 4);
	const lines = zlib.inflateSync(png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IDAT') + 4 + length));
	assert.equal(lines.length, 1001 * 500);
	// The colour changes along a line through the middle of the upper bars: 13 bars, the first day is empty.
	const line = lines.subarray(1001 * 190, 1001 * 191);
	assert.equal(line.filter((color, x) => color === 3 && line[x - 1] !== 3).length, 13);
	for (const empty of [days.map((day) => ({ ...day, messages: 0, voiceSeconds: 0 })), days.slice(0, 1)]) assert.ok(drawDailyChart(empty).length);
});

test('the scale ends on a round number at or above the highest value', () => {
	assert.deepEqual(scaleFor(1840), { step: 1000, top: 2000 });
	assert.deepEqual(scaleFor(7), { step: 5, top: 10 });
	assert.deepEqual(scaleFor(0, 1), { step: 1, top: 1 });
	assert.deepEqual([0, 0.5, 500, 1500, 2e6].map(formatTick), ['0', '0.5', '500', '1.5K', '2M']);
});
