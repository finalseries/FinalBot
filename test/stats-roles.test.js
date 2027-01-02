const { test } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../services/stats/store.ts');
const lifecycle = require('../services/lifecycle.ts');

function setup(t) {
	const saved = [];
	const fetched = [];
	const held = new Set();
	const change = { roleId: 'active', add: [], remove: [] };
	const guild = {
		id: 'guild',
		roles: { cache: new Map() },
		members: {
			me: { permissions: { has: () => true } },
			async fetch({ user }) {
				fetched.push(user);
				return {
					roles: {
						cache: { has: () => held.has(user) },
						add: async () => held.add(user),
						remove: async () => held.delete(user),
					},
				};
			},
		},
	};
	guild.roles.cache.set('active', {
		id: 'active',
		guild,
		editable: true,
		permissions: { has: () => false },
	});
	t.mock.method(store, 'getStore', () => ({
		roleChanges: () => [change],
		saveGrants: (guildId, roleId, batch) => saved.push({ guildId, roleId, ...batch }),
	}));
	const stopping = t.mock.method(lifecycle, 'isShuttingDown', () => false);
	// Load with this test's store and a fresh skip list.
	delete require.cache[require.resolve('../services/stats/roles.ts')];
	const { updateRoles } = require('../services/stats/roles.ts');
	return { change, held, fetched, saved, stopping, run: () => updateRoles(guild) };
}

function watchNext(ids) {
	let reads = 0;
	Object.defineProperty(ids, ids.length, {
		get() {
			reads++;
			return 'outside-batch';
		},
	});
	return () => reads;
}

test('a full batch of removals reads neither later removals nor any additions', async (t) => {
	const { change, held, fetched, saved, run } = setup(t);
	const removed = Array.from({ length: 200 }, (_, i) => String(i));
	for (const id of removed) held.add(id);
	change.remove = [...removed];
	const extraRemove = watchNext(change.remove);
	const extraAdd = watchNext(change.add);
	await run();
	assert.equal(extraRemove(), 0);
	assert.equal(extraAdd(), 0);
	assert.deepEqual(fetched, removed);
	assert.equal(held.size, 0);
	assert.deepEqual(saved, [{ guildId: 'guild', roleId: 'active', granted: [], removed }]);
});

test('skip ineligible users and fill the batch before the first fetch resolves', async (t) => {
	const { change, held, fetched, saved, run } = setup(t);
	let now = Date.now();
	t.mock.method(Date, 'now', () => now);
	held.add('already');
	change.add = ['already'];
	await run();
	assert.deepEqual(saved, []);
	fetched.length = 0;

	const removed = Array.from({ length: 198 }, (_, i) => String(i));
	change.remove = [...removed];
	change.add = ['first', 'already', 'second'];
	const extraAdd = watchNext(change.add);
	const pending = run();
	now += 6 * 60 * 60 * 1000;
	change.add[2] = 'replacement';
	await pending;
	assert.equal(extraAdd(), 0);
	const granted = ['first', 'second'];
	assert.deepEqual(fetched, [...removed, ...granted]);
	assert.deepEqual(saved, [{ guildId: 'guild', roleId: 'active', granted, removed }]);
});

test('shutdown saves only the work finished before the next job', async (t) => {
	const { change, fetched, saved, stopping, run } = setup(t);
	change.remove = ['old'];
	change.add = ['first', 'second'];
	stopping.mock.mockImplementation(() => fetched.length === 2);
	await run();
	assert.deepEqual(fetched, ['old', 'first']);
	assert.deepEqual(saved, [
		{ guildId: 'guild', roleId: 'active', granted: ['first'], removed: ['old'] },
	]);
});
