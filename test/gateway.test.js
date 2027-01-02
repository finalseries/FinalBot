const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client, Events, Status } = require('discord.js');
const { watchGateway } = require('../host/gateway.ts');

function setup(t) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-test-'));
	const readyFile = path.join(dir, 'ready');
	fs.writeFileSync(readyFile, 'left over');
	const shard = { status: Status.Ready };
	const client = Object.assign(new EventEmitter(), { ready: true, isReady: () => client.ready, ws: { shards: [shard] } });
	const state = { time: 0, stuck: 0, logged: [] };
	const record = (...args) => state.logged.push(args.join(' '));
	const gateway = watchGateway(client, {
		onStuck: () => {
			state.stuck += 1;
		},
		log: { info: record, warn: record, error: record },
		readyFile,
		now: () => state.time,
		offlineLimitMs: 1000,
	});
	t.after(() => {
		gateway.stop();
		fs.rmSync(dir, { recursive: true, force: true });
	});
	return { client, shard, state, gateway, readyFile };
}

test('the ready file is removed at the start and written only while connected', (t) => {
	const { client, shard, gateway, readyFile } = setup(t);
	assert.equal(fs.existsSync(readyFile), false);
	shard.status = Status.Connecting;
	gateway.check();
	assert.equal(fs.existsSync(readyFile), false, 'client.isReady() alone is not enough');
	shard.status = Status.Ready;
	client.emit(Events.ClientReady);
	assert.equal(fs.existsSync(readyFile), true);
});

test('only a bot that stays offline is restarted, once', (t) => {
	const { shard, state, gateway } = setup(t);
	shard.status = Status.Connecting;
	state.time = 999;
	gateway.check();
	shard.status = Status.Ready;
	gateway.check();
	shard.status = Status.Connecting;
	state.time = 1998;
	gateway.check();
	assert.equal(state.stuck, 0, 'the clock restarts after a reconnect');
	state.time = 1999;
	gateway.check();
	gateway.check();
	assert.equal(state.stuck, 1);
});

test('an async event handler that rejects is logged instead of ending the process', async (t) => {
	const client = new Client({ intents: [] });
	const logged = [];
	const gateway = watchGateway(client, {
		onStuck: () => undefined,
		log: { info: () => undefined, warn: () => undefined, error: (...args) => logged.push(args.join(' ')) },
		readyFile: path.join(os.tmpdir(), `gateway-test-${process.pid}`),
	});
	t.after(async () => {
		gateway.stop();
		await client.destroy();
	});
	client.on(Events.MessageCreate, async () => {
		throw new Error('handler failed');
	});
	client.emit(Events.MessageCreate, {});
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(logged.length, 1);
	assert.match(logged[0], /handler failed/);
});
