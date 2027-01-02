// The settings somebody gives their own bot: .env, what is on, which commands are offered.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applicationId } = require('../services/env.ts');
const { describeFeatures, listFeatures } = require('../services/features.ts');
const { sessionSecret } = require('../services/web/session.ts');

const ROOT = path.join(__dirname, '..');

test('the application id comes from CLIENT_ID, or from the token', () => {
	const token = `${Buffer.from('123456789012345678').toString('base64')}.abc.def`;
	assert.equal(applicationId({ TOKEN: token }), '123456789012345678');
	assert.equal(applicationId({ TOKEN: token, CLIENT_ID: '9' }), '9');
	assert.equal(applicationId({}), undefined);
});

test('the example needs only TOKEN, and names settings that exist', () => {
	const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
	const names = (pattern) => [...example.matchAll(pattern)].map(([, name]) => name);
	assert.deepEqual(names(/^([A-Z_]+)=/gm), ['TOKEN']);
	const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
	for (const name of names(/^#([A-Z_]+)=/gm)) assert.ok(readme.includes(`\`${name}\``), `${name} is missing in the README`);
});

test('the start says what is on and how to turn on the rest', () => {
	const lines = describeFeatures({ MEDIA_AUTO_DOWNLOAD: 'true' }).join('\n');
	assert.match(lines, /On: .*auto-parsing/);
	assert.match(lines, /Off: exchange balances.*Needs/);
	const off = listFeatures({ BINANCE_API_KEY: 'k' }).find(({ name }) => name.includes('/portfolio'));
	assert.equal(off.on, false);
});

test('with only a token, commands that need more are not offered', () => {
	const script = `
		process.loadEnvFile = () => undefined;
		const { commands } = require('./host/collectCommands.ts').collectCommands();
		require('node:assert/strict').equal(require.cache[require.resolve('ccxt')], undefined);
		console.log(JSON.stringify(commands.map((c) => c.data.name).sort()));
	`;
	const names = (env) => JSON.parse(execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', script], {
		cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
	}).trim().split('\n').at(-1));
	assert.deepEqual(names({}), ['auto-parse', 'logger', 'ping', 'stats', 'stats-admin', 'user', 'voice-hub', 'x', '解析链接']);
	const withKeys = names({ BYBIT_API_KEY: 'k', BYBIT_SECRET: 's', ADMIN_API_URL: 'http://admin.test', ADMIN_API_TOKEN: 't' });
	assert.ok(['portfolio', 'movie', 'anime', 'owner'].every((name) => withKeys.includes(name)));
});

test('the web page makes up its own secret once, and refuses a short one', (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-secret-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const made = sessionSecret(path.join(dir, 'data'), undefined);
	assert.match(made, /^[0-9a-f]{64}$/);
	assert.equal(sessionSecret(path.join(dir, 'data'), ''), made);
	assert.equal(sessionSecret(dir, 'x'.repeat(32)), 'x'.repeat(32));
	assert.throws(() => sessionSecret(dir, 'short'), /32 characters/);
});

test('the magnet status follows the same URL and allowlist checks as the relay', () => {
	const on = (env) => listFeatures(env).find(({ name }) => name.includes('magnet')).on;
	const config = { MAGNET_WEBHOOK_URL: 'https://example.com', MAGNET_WEBHOOK_SECRET: 'test', MAGNET_USER_IDS: '123456' };
	assert.equal(on(config), true);
	assert.equal(on({ ...config, MAGNET_WEBHOOK_URL: 'invalid' }), false);
	assert.equal(on({ ...config, MAGNET_USER_IDS: 'not an id' }), false);
});
