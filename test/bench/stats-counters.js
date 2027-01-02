// Copy this file to the same path on the baseline, then run node test/bench/stats-counters.js on each revision.
const assert = require('node:assert/strict');
const stats = require('../../services/stats/store.ts');
const { hourOf } = require('../../services/stats/time.ts');

const now = Date.parse('2026-12-25T23:30:00Z');
const store = stats.createStore(':memory:', { timeZone: 'UTC', now: () => now });
stats.getStore = () => store;
const { updateCounters } = require('../../services/stats/counters.ts');

// 14 days, 30,000 users, 100 channels. The last seven days cover 168 complete hourly buckets.
function seed() {
	store.turnOn('g');
	store.ignore('g', { channels: ['99'], voice: 1 });
	for (let i = 0; i < 336; i++) {
		const row = (j, stride) => ({
			guildId: 'g',
			hour: hourOf(now) - i,
			channelId: String(j % 100),
			userId: String(((i * stride + j) % 30000) + 1),
		});
		store.add({
			messages: Array.from({ length: 1000 }, (_, j) => ({
				...row(j, 997),
				count: (j % 7) + 1,
			})),
			voice: Array.from({ length: 200 }, (_, j) => ({
				...row(j, 199),
				state: (i + j) % 4,
				seconds: j + 1,
			})),
			activities: [],
			members: [],
			users: [],
			channels: [],
		});
	}
}

async function measure(kinds, expected) {
	const cache = new Map();
	const guild = { id: 'g', channels: { cache } };
	for (const [index, kind] of kinds.entries()) {
		const channelId = String(index);
		store.addCounter('g', { channelId, kind, days: 7, template: '{count}' });
		cache.set(channelId, {
			async setName(name) {
				this.name = name;
			},
		});
	}
	const samples = [];
	for (let round = 0; round < 8; round++) {
		for (const channel of cache.values()) channel.name = '';
		const start = performance.now();
		await updateCounters(guild, store.guildConfig('g'));
		if (round) samples.push(+(performance.now() - start).toFixed(3));
		assert.deepEqual(
			Array.from(cache.values(), (channel) => channel.name),
			kinds.map((kind) => expected[kind]),
		);
	}
	console.log(kinds.join('+'), 'median ms', samples.toSorted((a, b) => a - b)[3], samples);
	for (const id of cache.keys()) store.removeCounter(id);
}

async function run() {
	seed();
	const { messages, voiceSeconds } = store.overview('g', 7);
	// Also check unrounded seconds on revisions with the dedicated query.
	if (store.counterTotal) {
		assert.equal(store.counterTotal('g', 'messages', 7), messages);
		assert.equal(store.counterTotal('g', 'voiceSeconds', 7), voiceSeconds);
	}
	console.log(process.version, { messages, voiceSeconds });
	const expected = {
		messages: messages.toLocaleString('en-US'),
		voice_hours: Math.round(voiceSeconds / 3600).toLocaleString('en-US'),
	};
	await measure(['voice_hours'], expected);
	await measure(['messages'], expected);
	await measure(['messages', 'voice_hours', 'messages', 'voice_hours'], expected);
}

run().finally(() => store.close());
