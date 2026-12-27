const { test } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../services/stats/store.ts');
const lifecycle = require('../services/lifecycle.ts');

const SIX_HOURS = 6 * 60 * 60 * 1000;

function setup(t) {
	const state = { now: 1700000000000, stopping: false, reads: [], saved: [] };
	state.clock = t.mock.method(Date, 'now', () => state.now);
	t.mock.method(lifecycle, 'isShuttingDown', () => state.stopping);
	const changes = new Map();
	t.mock.method(store, 'getStore', () => ({
		roleChanges: (id) => [changes.get(id)],
		saveGrants: (id, roleId, grants) => state.saved.push(grants),
	}));
	delete require.cache[require.resolve('../services/stats/roles.ts')];
	const { updateRoles } = require('../services/stats/roles.ts');

	state.run = (id, add = [], remove = []) => {
		const roleId = `role-${id}`;
		changes.set(id, { roleId, add, remove });
		const guild = {
			id,
			roles: { cache: new Map() },
			members: {
				me: { permissions: { has: () => true } },
				fetch: async ({ user }) => {
					state.reads.push(user);
					const hasRole = state.fetch ? await state.fetch(user) : true;
					const cache = new Set(hasRole ? [roleId] : []);
					const addRole = async () => cache.add(roleId);
					const removeRole = async () => cache.delete(roleId);
					return { roles: { cache, add: addRole, remove: removeRole } };
				},
			},
		};
		guild.roles.cache.set(roleId, {
			id: roleId,
			guild,
			editable: true,
			permissions: { has: () => false },
		});
		return updateRoles(guild);
	};
	return state;
}

test('idle guilds do not check the time for every cached member before expiry', async (t) => {
	const state = setup(t);
	const users = Array.from({ length: 100 }, (_, i) => String(i));
	for (let i = 0; i < 10; i++) await state.run(i, users);
	assert.equal(state.reads.length, 1000);

	state.now += SIX_HOURS - 1;
	state.clock.mock.resetCalls();
	for (let i = 0; i < 10; i++) await state.run(i);
	assert.ok(state.clock.mock.callCount() <= 10);
	for (let i = 0; i < 10; i++) await state.run(i, users);
	assert.equal(state.reads.length, 1000);
});

test('a clock rollback can put a later insertion first in line for expiry', async (t) => {
	const state = setup(t);
	await state.run('a', ['later']);
	state.now -= 100;
	await state.run('b', ['earlier']);
	state.now += SIX_HOURS;
	// Another guild expires the entry. Rolling back again must not revive it.
	await state.run('c');
	state.now--;
	await state.run('b', ['earlier']);
	await state.run('a', ['later']);
	assert.deepEqual(state.reads, ['later', 'earlier', 'earlier']);
	state.now += 101;
	await state.run('a', ['later']);
	assert.deepEqual(state.reads, ['later', 'earlier', 'earlier', 'later']);
});

test('slow lookups start each skip at completion and retry at exactly six hours', async (t) => {
	const state = setup(t);
	state.fetch = async (user) => {
		if (user === 'left') {
			state.now += 500;
			throw Object.assign(new Error('Unknown Member'), { code: 10007 });
		}
		return true;
	};
	const users = ['had', 'left'];
	await state.run('a', users);
	state.now += SIX_HOURS - 500;
	await state.run('a', users);
	assert.deepEqual(state.reads, ['had', 'left', 'had']);
	state.now += 500;
	await state.run('a', users);
	assert.deepEqual(state.reads, ['had', 'left', 'had', 'left']);
});

test('a queued grant rechecks a skip recorded while an earlier lookup was pending', async (t) => {
	const state = setup(t);
	state.fetch = async (user) => {
		if (user === 'slow') await state.run('a', ['queued']);
		return true;
	};
	await state.run('a', ['slow', 'queued']);
	assert.deepEqual(state.reads, ['slow', 'queued']);
	assert.deepEqual(state.saved, []);
});

test('disconnect and shutdown preserve completed changes in removal-first order', async (t) => {
	const state = setup(t);
	const warn = t.mock.method(console, 'warn', () => undefined);
	await state.run('a', ['had']);
	state.fetch = async (user) => {
		if (user === 'offline') throw new Error('offline');
		return user === 'old';
	};
	await state.run('a', ['had', 'new', 'offline', 'later'], ['old']);
	assert.equal(warn.mock.callCount(), 1);
	state.fetch = async () => {
		state.stopping = true;
		return false;
	};
	await state.run('a', ['offline', 'later']);
	assert.deepEqual(state.reads, ['had', 'old', 'new', 'offline', 'offline']);
	assert.deepEqual(state.saved, [
		{ granted: ['new'], removed: ['old'] },
		{ granted: ['offline'], removed: [] },
	]);
});
