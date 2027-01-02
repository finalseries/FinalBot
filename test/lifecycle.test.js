const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createLifecycle, waitUntil } = require('../services/lifecycle.ts');

function setup(options = {}) {
	const exits = [];
	const logged = [];
	const record = (...args) => logged.push(args.join(' '));
	const lifecycle = createLifecycle({ exit: (code) => exits.push(code), log: { info: record, warn: record, error: record }, ...options });
	return { ...lifecycle, exits, logged };
}

test('shutdown runs the phases in order, survives a failing step, and exits once', async () => {
	const { onShutdown, shutdown, isShuttingDown, exits } = setup();
	const order = [];
	onShutdown('flush', () => order.push('flush'));
	onShutdown('drain', async () => {
		await new Promise((resolve) => setTimeout(resolve, 10));
		order.push('drain');
	});
	onShutdown('stop', () => {
		throw new Error('broken step');
	});
	onShutdown('disconnect', () => order.push('disconnect'));
	assert.equal(isShuttingDown(), false);
	const first = shutdown('test');
	assert.equal(isShuttingDown(), true);
	assert.equal(shutdown('again', 1), first);
	await first;
	assert.deepEqual(order, ['drain', 'disconnect', 'flush']);
	assert.deepEqual(exits, [0]);
});

test('a step that hangs does not keep the process alive', async () => {
	const { onShutdown, shutdown, exits } = setup({ limitMs: 20 });
	onShutdown('drain', () => new Promise(() => undefined));
	shutdown('test', 1);
	await new Promise((resolve) => setTimeout(resolve, 60));
	assert.deepEqual(exits, [1]);
});

test('an unhandled rejection is logged only; an uncaught exception stops with code 1', async () => {
	const { installProcessHandlers, isShuttingDown, exits, logged } = setup();
	const target = new EventEmitter();
	installProcessHandlers(target);
	target.emit('unhandledRejection', new Error('nobody waited'));
	assert.equal(isShuttingDown(), false);
	assert.match(logged[0], /Unhandled rejection.*nobody waited/);
	target.emit('uncaughtException', new Error('boom'));
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(exits, [1]);
});

test('SIGTERM stops cleanly and a second signal does not wait', async () => {
	const { installProcessHandlers, onShutdown, exits } = setup();
	const target = new EventEmitter();
	installProcessHandlers(target);
	let finish;
	onShutdown('drain', () => new Promise((resolve) => {
		finish = resolve;
	}));
	target.emit('SIGTERM');
	target.emit('SIGINT');
	assert.deepEqual(exits, [1]);
	await new Promise((resolve) => setImmediate(resolve));
	finish();
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(exits, [1, 0]);
});

test('waitUntil reports whether the condition came true in time', async () => {
	let ready = false;
	setTimeout(() => {
		ready = true;
	}, 10);
	assert.equal(await waitUntil(() => ready, 500, 5), true);
	assert.equal(await waitUntil(() => false, 20, 5), false);
});
