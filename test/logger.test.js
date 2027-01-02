const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createLogger, installLogFormat } = require('../services/logger.ts');

const now = () => new Date('2027-01-02T13:04:05Z');

function fakeConsole() {
	const lines = [];
	const target = {};
	for (const method of ['debug', 'log', 'info', 'warn', 'error']) target[method] = (...args) => lines.push([method, ...args]);
	return { lines, target };
}

test('a logger puts its module in front and goes through console as it is now', (t) => {
	const calls = [];
	for (const method of ['debug', 'log', 'warn', 'error']) t.mock.method(console, method, (...args) => calls.push([method, ...args]));
	const log = createLogger('voice');
	log.debug('a');
	log.info('b', 1);
	log.warn('c');
	log.error('d');
	assert.deepEqual(calls, [['debug', '[voice]', 'a'], ['log', '[voice]', 'b', 1], ['warn', '[voice]', 'c'], ['error', '[voice]', 'd']]);
});

test('lines get the time in TIMEZONE and the level', () => {
	const { lines, target } = fakeConsole();
	installLogFormat({ env: {}, target, now });
	target.log('[bot]', 'Ready', { a: 1 });
	target.warn('100%');
	assert.deepEqual(lines, [['log', '2027-01-02 21:04:05 INFO  [bot] Ready { a: 1 }'], ['warn', '2027-01-02 21:04:05 WARN  100%']]);

	const london = fakeConsole();
	installLogFormat({ env: { TIMEZONE: 'Europe/London' }, target: london.target, now });
	london.target.error(new Error('boom'));
	assert.match(london.lines[0][1], /^2027-01-02 13:04:05 ERROR Error: boom\n {4}at /);
});

test('LOG_LEVEL leaves out what is less important; an unknown one is said and means info', () => {
	const printed = (LOG_LEVEL) => {
		const { lines, target } = fakeConsole();
		installLogFormat({ env: { LOG_LEVEL }, target, now });
		for (const method of ['debug', 'log', 'info', 'warn', 'error']) target[method]('x');
		return lines;
	};
	const methods = (level) => printed(level).map(([method]) => method);
	assert.deepEqual(methods('debug'), ['debug', 'log', 'info', 'warn', 'error']);
	assert.deepEqual(methods(''), ['log', 'info', 'warn', 'error']);
	assert.deepEqual(methods(' WARN '), ['warn', 'error']);
	assert.deepEqual(methods('error'), ['error']);
	const unknown = printed('loud');
	assert.match(unknown[0][1], /\[setup\] LOG_LEVEL "loud" is unknown, using info/);
	assert.deepEqual(unknown.slice(1).map(([method]) => method), ['log', 'info', 'warn', 'error']);
});

test('the admin gets every line without the time and level it adds itself', () => {
	const script = `
		const { createLogger, installLogFormat } = require('./services/logger.ts');
		installLogFormat();
		const sent = [];
		globalThis.fetch = async (url, { body }) => { sent.push(...JSON.parse(body).logs ?? JSON.parse(body).entries ?? [JSON.parse(body)]); return { ok: true, json: async () => ({ success: true, data: {} }) }; };
		const admin = require('./services/adminApi.ts');
		admin.installConsoleCapture('discord');
		createLogger('voice').info('quiet');
		createLogger('voice').warn('loud');
		require('./services/lifecycle.ts').onShutdown('flush', () => new Promise((resolve) => setTimeout(resolve, 50)));
		process.on('exit', () => process.stdout.write('SENT ' + JSON.stringify(sent)));
		require('./services/lifecycle.ts').shutdown('test');
	`;
	const output = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', script], {
		cwd: path.join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
		env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LOG_LEVEL: 'warn', ADMIN_API_URL: 'http://admin.test', ADMIN_API_TOKEN: 't' },
	});
	const [printed, sent] = output.split('SENT ');
	assert.equal(printed, '');
	assert.match(sent, /"level":"info"[^}]*"message":"\[voice\] quiet"/);
	assert.match(sent, /"level":"warn"[^}]*"message":"\[voice\] loud"/);
});
