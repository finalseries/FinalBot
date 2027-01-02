const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { syncCommands, registerCommands } = require('../host/registerCommands.ts');

const command = (name, extra = {}) => ({ data: { name, toJSON: () => ({ name }) }, ...extra });
const commands = [command('ping'), command('x', { global: true })];
let dir;
let calls;
let base;

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'register-test-'));
	calls = [];
	const remote = new Map();
	base = {
		rest: { get: async (route) => remote.get(route), put: async (route, { body }) => {
			calls.push([route, body.map((c) => c.name)]);
			const registered = body.map((entry, id) => ({ ...entry, id, version: calls.length }));
			remote.set(route, registered);
			return registered;
		} },
		clientId: '10',
		guildId: '20',
		commands,
		log: { info: () => undefined, warn: () => undefined },
		stateFile: path.join(dir, 'data', 'registered.json'),
	};
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('global and server commands go to their own scope', async () => {
	await registerCommands(base);
	assert.deepEqual(calls, [['/applications/10/guilds/20/commands', ['ping']], ['/applications/10/commands', ['x']]]);
});

test('without a server of its own, only the global commands are registered', async () => {
	await registerCommands({ ...base, guildId: undefined });
	assert.deepEqual(calls, [['/applications/10/commands', ['x']]]);
});

test('registers at the first start and again only when something changed', async () => {
	assert.equal(await syncCommands(base), true);
	assert.equal(await syncCommands(base), false);
	assert.equal(calls.length, 2);
	assert.equal(await syncCommands({ ...base, commands: [...commands, command('new')] }), true);
	assert.equal(await syncCommands({ ...base, commands: [...commands, command('new')], guildId: '21' }), true);
	assert.equal(calls.length, 6);
});

test('a failed registration does not throw and is tried again at the next start', async () => {
	const failing = { ...base, rest: { put: async () => {
		throw new Error('Missing Access');
	} } };
	assert.equal(await syncCommands(failing), false);
	assert.equal(await syncCommands(base), true);
});

test('manual changes and partial failures invalidate a previously synced definition', async () => {
	await syncCommands(base);
	const changed = { ...base, commands: [command('manual')] };
	await registerCommands(changed);
	assert.equal(await syncCommands(changed), false);
	assert.equal(await syncCommands(base), true);
	const put = async (route, options) => {
		if (!route.includes('/guilds/')) throw new Error('global failed');
		return base.rest.put(route, options);
	};
	await assert.rejects(registerCommands({ ...changed, rest: { ...base.rest, put } }), /global failed/);
	assert.equal(await syncCommands(base), true);
	assert.deepEqual(calls.at(-2)[1], ['ping']);
});

test('a separate deployment can change the remote commands without touching the startup record', async () => {
	await syncCommands(base);
	await registerCommands({ ...base, commands: [command('elsewhere')], stateFile: path.join(dir, 'other.json') });
	assert.equal(await syncCommands(base), true);
	assert.deepEqual(calls.at(-2)[1], ['ping']);
	assert.equal(await syncCommands(base), false);
	const unavailable = { ...base.rest, get: async () => { throw new Error('unavailable'); } };
	assert.equal(await syncCommands({ ...base, rest: unavailable }), false);
	assert.equal(calls.length, 6);
});
