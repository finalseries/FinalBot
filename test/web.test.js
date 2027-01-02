const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createSealer, readCookie } = require('../services/web/session.ts');
const { createDiscord, managedGuilds, SignedOut } = require('../services/web/discord.ts');
const { createStore } = require('../services/stats/store.ts');
const { createWebApp, safeNext } = require('../services/web/app.ts');

const SECRET = 'x'.repeat(40);

function distDir(t) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-web-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	fs.mkdirSync(path.join(dir, 'assets'));
	fs.writeFileSync(path.join(dir, 'index.html'), '<title>page</title>');
	fs.writeFileSync(path.join(dir, 'assets', 'app.js'), '1');
	fs.writeFileSync(path.join(dir, 'assets', 'big.js'), 'const big = 1;');
	fs.writeFileSync(path.join(dir, 'assets', 'big.js.br'), zlib.brotliCompressSync('const big = 1;'));
	fs.writeFileSync(path.join(dir, 'assets', 'big.js.gz'), zlib.gzipSync('const big = 1;'));
	return dir;
}

// A running server with a stand-in for Discord and for the statistics.
async function start(t, options = {}) {
	const calls = [];
	const discord = {
		authorizeUrl: (state) => `https://discord.test/authorize?state=${state}`,
		exchange: async () => ({ token: 'token-1', expiresAt: Date.now() + 1000 * 3600 }),
		user: async () => ({ id: '7', name: 'Ann', avatar: null }),
		guilds: async () => [
			{ id: '1', name: 'Mine', icon: null, seesAll: false },
			{ id: '2', name: 'Statistics off', icon: null, seesAll: true },
			{ id: '3', name: 'Owned', icon: null, seesAll: true },
		],
		revoke: async () => undefined,
		...options.discord,
	};
	const read = (what, answer) => (...args) => {
		calls.push([what, ...args].join(' '));
		if (options.broken) throw new Error('database is locked');
		return answer;
	};
	const enabled = ['1', '3', '9'];
	const store = options.store ?? {
		timezoneName: '台北时间',
		enabledGuilds: () => enabled,
		isEnabled: (id) => enabled.includes(id),
		overview: read('overview', { messages: 1 }),
		heatmap: read('heatmap', { messages: [] }),
		top: read('top', [{ id: 'c1', name: 'general', public: true, value: 5 }, { id: 'c2', name: 'secret-plans', public: false, value: 3 }]),
	};
	const app = createWebApp({ discord: options.noLogin ? null : discord, store, secret: SECRET, secure: true, distDir: distDir(t), sourceUrl: 'https://code.test', api: options.store && ((_request, response) => response.status(418).end()) });
	const server = app.listen(0, '127.0.0.1');
	await new Promise((resolve) => server.once('listening', resolve));
	t.after(() => server.close());
	const base = `http://127.0.0.1:${server.address().port}`;
	const get = (url, cookie, init = {}) => fetch(base + url, { redirect: 'manual', headers: cookie ? { cookie } : {}, ...init });
	return { get, calls };
}

const cookieFrom = (response, name) => response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`) && !line.startsWith(`${name}=;`))?.split(';')[0];

async function signIn(get, next = '/') {
	const login = await get(`/auth/login?next=${encodeURIComponent(next)}`);
	const state = new URL(login.headers.get('location')).searchParams.get('state');
	const back = await get(`/auth/callback?code=abc&state=${state}`, cookieFrom(login, 'finalbot_login'));
	return { back, cookie: cookieFrom(back, 'finalbot_session') };
}

test('a sealed cookie opens only unchanged, in time, for its purpose and with its secret', () => {
	let now = 1000;
	const sealer = createSealer(SECRET, () => now);
	const sealed = sealer.seal('session', { token: 'secret-token' }, 2000);
	assert.deepEqual(sealer.open('session', sealed), { token: 'secret-token' });
	assert.ok(!Buffer.from(sealed, 'base64url').includes('secret-token'));
	assert.equal(sealer.open('login', sealed), null);
	assert.equal(createSealer('y'.repeat(40), () => now).open('session', sealed), null);
	const changed = Buffer.from(sealed, 'base64url');
	changed[changed.length - 1] ^= 1;
	assert.equal(sealer.open('session', changed.toString('base64url')), null);
	assert.equal(sealer.open('session', 'rubbish'), null);
	assert.equal(sealer.open('session', undefined), null);
	now = 2000;
	assert.equal(sealer.open('session', sealed), null);
});

test('cookies are read by their exact name', () => {
	assert.equal(readCookie('a=1; finalbot_session=abc=; xfinalbot_session=no', 'finalbot_session'), 'abc=');
	assert.equal(readCookie('xfinalbot_session=no', 'finalbot_session'), undefined);
	assert.equal(readCookie(undefined, 'finalbot_session'), undefined);
});

test('only owners, administrators and server managers get in', () => {
	const guild = (id, permissions, owner = false) => ({ id, name: id, icon: null, owner, permissions });
	const found = managedGuilds([guild('member', '1024'), guild('owner', '0', true), guild('admin', '8'), guild('manager', '32'), guild('big', String((1n << 50n) | 32n))]);
	assert.deepEqual(found.map(({ id, seesAll }) => [id, seesAll]), [['owner', true], ['admin', true], ['manager', false], ['big', false]]);
});

test('after signing in, only addresses on this site are followed', () => {
	assert.equal(safeNext('/servers/1?days=30'), '/servers/1?days=30');
	for (const bad of ['//evil.test', '/\\evil.test', 'https://evil.test', '/a\nb', '', undefined, ['/a'], '/\t/evil.test']) assert.equal(safeNext(bad), '/');
});

test('signing in: state is checked, the cookie is protected, and the visitor returns to the page', async (t) => {
	const { get } = await start(t);
	const { back, cookie } = await signIn(get, '/servers/1');
	assert.equal(back.headers.get('location'), '/servers/1');
	const line = back.headers.getSetCookie().find((value) => value.startsWith('finalbot_session='));
	assert.match(line, /HttpOnly/);
	assert.match(line, /Secure/);
	assert.match(line, /SameSite=Lax/);
	assert.ok(!line.includes('token-1'));
	const me = await (await get('/api/me', cookie)).json();
	assert.equal(me.user.name, 'Ann');
	// Not the one with statistics off, nor one the visitor doesn't manage.
	assert.deepEqual(me.guilds.map(({ id }) => id), ['1', '3']);
	assert.ok(!JSON.stringify(me).includes('token-1'));
});

test('a sign-in nobody here started is refused', async (t) => {
	const { get } = await start(t);
	const login = await get('/auth/login');
	const cookie = cookieFrom(login, 'finalbot_login');
	assert.equal((await get('/auth/callback?code=abc&state=other', cookie)).headers.get('location'), '/?login=expired');
	assert.equal((await get('/auth/callback?code=abc&state=x')).headers.get('location'), '/?login=expired');
	const state = new URL(login.headers.get('location')).searchParams.get('state');
	const refused = await get(`/auth/callback?error=access_denied&state=${state}`, cookie);
	assert.equal(refused.headers.get('location'), '/?login=cancelled');
	assert.equal(cookieFrom(refused, 'finalbot_session'), undefined);
});

test('numbers need a sign-in and a server the visitor manages', async (t) => {
	const { get, calls } = await start(t);
	assert.equal((await get('/api/guilds/1/overview')).status, 401);
	assert.equal((await get('/api/guilds/1/overview', 'finalbot_session=forged')).status, 401);
	assert.deepEqual(calls, []);
	const { cookie } = await signIn(get);
	assert.equal((await get('/api/guilds/1/overview?days=30', cookie)).status, 200);
	assert.ok(calls.includes('overview 1 30'));
	for (const id of ['2', '9', '404', '1%2F..%2F9']) assert.equal((await get(`/api/guilds/${id}/overview`, cookie)).status, 404, id);
	assert.equal((await get('/api/guilds/1/overview?days=9999', cookie)).status, 400);
	assert.equal((await get('/api/guilds/1/overview?days=7&days=14', cookie)).status, 400);
	assert.equal((await get('/api/guilds/%/overview', cookie)).status, 400);
	assert.equal((await get('/api/guilds/1/top/passwords', cookie)).status, 404);
	assert.ok(calls.every((call) => call.split(' ')[1] === '1'));
});

test('hidden channels keep their name from managers who may not see them', async (t) => {
	const { get } = await start(t);
	const { cookie } = await signIn(get);
	const names = async (id) => (await (await get(`/api/guilds/${id}/top/message_channels`, cookie)).json()).map(({ name }) => name);
	assert.deepEqual(await names('1'), ['general', null]);
	assert.deepEqual(await names('3'), ['general', 'secret-plans']);
});

test('the same numbers are asked for once', async (t) => {
	const { get, calls } = await start(t);
	const { cookie } = await signIn(get);
	await Promise.all([1, 2, 3].map(() => get('/api/guilds/1/heatmap', cookie)));
	assert.equal(calls.filter((call) => call.includes('heatmap')).length, 1);
});

test('when Discord ends the sign-in, so do we; when something is down, the visitor stays signed in', async (t) => {
	t.mock.method(console, 'warn', () => undefined);
	const ended = await start(t, { discord: { guilds: async () => { throw new SignedOut('no'); } } });
	const first = await signIn(ended.get);
	const refused = await ended.get('/api/me', first.cookie);
	assert.equal(refused.status, 401);
	assert.match(refused.headers.getSetCookie()[0], /^finalbot_session=;/);

	const down = await start(t, { broken: true });
	const second = await signIn(down.get);
	const failed = await down.get('/api/guilds/1/overview', second.cookie);
	assert.equal(failed.status, 502);
	assert.deepEqual(await failed.json(), { error: 'unavailable' });
	assert.deepEqual(failed.headers.getSetCookie(), []);
});

test('signing out clears the cookie and gives the access back to Discord', async (t) => {
	const revoked = [];
	const { get } = await start(t, { discord: { revoke: async (token) => revoked.push(token) } });
	const { cookie } = await signIn(get);
	const out = await get('/auth/logout', cookie, { method: 'POST', headers: { cookie } });
	assert.match(out.headers.getSetCookie()[0], /^finalbot_session=;/);
	assert.deepEqual(revoked, ['token-1']);
	assert.equal((await get('/auth/logout', cookie)).status, 404);
});

test('without the sign-in settings the page still opens and says so', async (t) => {
	const { get } = await start(t, { noLogin: true });
	assert.deepEqual(await (await get('/api/me')).json(), { user: null, loginReady: false, guilds: [], timezone: '台北时间', sourceUrl: 'https://code.test', apiReady: false });
	assert.equal((await get('/auth/login')).headers.get('location'), '/');
	assert.equal((await get('/healthz')).status, 200);
});

// Real statistics file, server 1 turned on.
function keyStore(t) {
	const store = createStore(':memory:');
	t.after(() => store.close());
	store.turnOn('1');
	return store;
}
const PAGE = { 'x-finalbot': '1', 'content-type': 'application/json' };

test('single-server requests check the current setting after Discord responds, even with cached numbers', async (t) => {
	const store = keyStore(t);
	const list = t.mock.method(store, 'enabledGuilds');
	const guild = { id: '1', name: 'Mine', icon: null, seesAll: true };
	const guilds = t.mock.fn(async () => {
		await new Promise((resolve) => setImmediate(resolve));
		store.turnOff('1');
		return [guild];
	});
	const { get } = await start(t, { store, discord: { guilds } });
	const { cookie } = await signIn(get);
	const overview = () => get('/api/guilds/1/overview', cookie);
	const me = async () => (await (await get('/api/me', cookie)).json()).guilds;
	assert.equal((await overview()).status, 404);
	store.turnOn('1');
	assert.deepEqual(await me(), [{ id: '1', name: 'Mine', icon: null }]);
	assert.equal((await overview()).status, 200);
	store.turnOff('1');
	assert.equal((await overview()).status, 404);
	assert.deepEqual(await me(), []);
	assert.equal(guilds.mock.callCount(), 1);
	assert.equal(list.mock.callCount(), 0);
});

test('a small installation lists many managed servers in Discord order with one query', async (t) => {
	const store = keyStore(t);
	store.turnOn('9');
	const list = t.mock.method(store, 'enabledGuilds');
	const check = t.mock.method(store, 'isEnabled');
	const guilds = async () => Array.from({ length: 200 }, (_, i) => ({ id: String(200 - i), name: 'Mine', icon: null, seesAll: true }));
	const { get } = await start(t, { store, discord: { guilds } });
	const { cookie } = await signIn(get);
	const me = await (await get('/api/me', cookie)).json();
	assert.deepEqual(me.guilds.map(({ id }) => id), ['9', '1']);
	assert.equal(list.mock.callCount(), 1);
	assert.equal(check.mock.callCount(), 0);
});

test('numbers expire after 30 seconds and Discord access after five minutes, with failed lookups retried', async (t) => {
	t.mock.method(console, 'warn', () => undefined);
	const startTime = Date.now();
	let now = startTime;
	t.mock.method(Date, 'now', () => now);
	const guilds = t.mock.fn(async () => [{ id: '1', name: 'Mine', icon: null, seesAll: true }]);
	const { get, calls } = await start(t, { discord: { guilds } });
	const { cookie } = await signIn(get);
	const read = () => get('/api/guilds/1/overview', cookie);
	assert.equal((await read()).status, 200);
	now += 30000 - 1;
	assert.equal((await read()).status, 200);
	assert.equal(calls.length, 1);
	now++;
	assert.equal((await read()).status, 200);
	assert.equal(calls.length, 2);
	guilds.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
	now = startTime + 5 * 60 * 1000 - 1;
	assert.equal((await read()).status, 200);
	now++;
	const down = await read();
	assert.equal(down.status, 502);
	assert.deepEqual(down.headers.getSetCookie(), []);
	guilds.mock.mockImplementationOnce(async () => { throw new SignedOut('revoked'); });
	const revoked = await read();
	assert.equal(revoked.status, 401);
	assert.match(revoked.headers.getSetCookie()[0], /^finalbot_session=;/);
});

test('API keys: made once, listed without the key, and removed', async (t) => {
	t.mock.method(console, 'log', () => undefined);
	const store = keyStore(t);
	const { get } = await start(t, { store });
	const { cookie } = await signIn(get);
	const make = (name, id = '1') => get(`/api/guilds/${id}/keys`, cookie, { method: 'POST', headers: { ...PAGE, cookie }, body: JSON.stringify({ name }) });
	assert.equal((await (await get('/api/me', cookie)).json()).apiReady, true);
	const list = t.mock.method(store, 'enabledGuilds');

	const made = await make('  My   site ');
	assert.equal(made.status, 201);
	const { key } = await made.json();
	assert.match(key, /^fb_[\w-]{43}$/);
	assert.equal(store.apiKeyGuild(key), '1');
	const listed = await (await get('/api/guilds/1/keys', cookie)).json();
	assert.deepEqual(listed.map(({ name, createdBy }) => [name, createdBy.id]), [['My site', '7']]);
	assert.ok(!JSON.stringify(listed).includes(key));

	assert.deepEqual([(await make('My site')).status, (await make(' ')).status, (await make('x'.repeat(41))).status, (await make(5)).status], [409, 400, 400, 400]);
	for (const name of ['b', 'c', 'd', 'e']) assert.equal((await make(name)).status, 201);
	assert.deepEqual(await (await make('f')).json(), { error: 'tooMany' });

	const remove = () => get('/api/guilds/1/keys/My%20site', cookie, { method: 'DELETE', headers: { ...PAGE, cookie } });
	assert.equal((await remove()).status, 200);
	assert.equal(store.apiKeyGuild(key), null);
	assert.equal((await remove()).status, 404);

	for (const name of ['.', '..', 'a/b?x&y+z']) {
		const created = await make(name);
		assert.equal(created.status, 201);
		const { key: token } = await created.json();
		const removed = await get('/api/guilds/1/keys?name=' + encodeURIComponent(name), cookie, { method: 'DELETE', headers: { ...PAGE, cookie } });
		assert.equal(removed.status, 200);
		assert.equal(store.apiKeyGuild(token), null);
	}
	assert.equal(list.mock.callCount(), 0);
});

test('API keys: only from this page, signed in, with the permission right now', async (t) => {
	const store = keyStore(t);
	store.turnOn('9');
	let manages = true;
	const { get } = await start(t, { store, discord: { guilds: async () => (manages ? [{ id: '1', name: 'Mine', icon: null, seesAll: true }] : []) } });
	const { cookie } = await signIn(get);
	const make = (headers, { id = '1', body = '{"name":"site"}' } = {}) => get(`/api/guilds/${id}/keys`, cookie, { method: 'POST', headers, body });
	assert.equal((await make({ 'content-type': 'application/json', cookie })).status, 403);
	assert.equal((await make(PAGE)).status, 401);
	assert.equal((await get('/api/guilds/1/keys')).status, 401);
	assert.equal((await make({ ...PAGE, cookie }, { id: '9' })).status, 404);
	assert.equal((await make({ ...PAGE, cookie }, { body: '{' })).status, 400);
	// Reading may use an answer of a few minutes ago; making a key may not.
	assert.equal((await get('/api/guilds/1/keys', cookie)).status, 200);
	manages = false;
	assert.equal((await make({ ...PAGE, cookie })).status, 404);
	assert.deepEqual(store.apiKeys('1'), []);
});

test('errors in the page reach the log on one line, and not without end', async (t) => {
	const lines = [];
	t.mock.method(console, 'warn', (...parts) => lines.push(parts.join(' ')));
	const { get } = await start(t);
	const send = (headers = PAGE, body = { message: 'a\nb', stack: 'x'.repeat(5000), page: '/', other: 'no' }) =>
		get('/api/client-errors', undefined, { method: 'POST', headers, body: JSON.stringify(body) });
	assert.equal((await send({ 'content-type': 'application/json' })).status, 403);
	assert.equal((await send()).status, 204);
	assert.equal(lines.length, 1);
	assert.ok(!lines[0].includes('\n') && lines[0].length < 2600);
	const answers = await Promise.all(Array.from({ length: 70 }, () => send()));
	const refused = answers.find(({ status }) => status === 429);
	assert.ok(Number(refused.headers.get('retry-after')) > 0);
});

test('one person asking all the time is told to wait', async (t) => {
	const { get } = await start(t);
	const { cookie } = await signIn(get);
	// More than two minutes' worth, in case a new minute begins meanwhile.
	const answers = [];
	for (let i = 0; i < 7; i++) answers.push(...await Promise.all(Array.from({ length: 100 }, () => get('/api/me', cookie))));
	assert.ok(answers.some(({ status }) => status === 429));
	assert.equal((await get('/api/me')).status, 200);
});

test('the health check fails when the statistics cannot be read', async (t) => {
	t.mock.method(console, 'warn', () => undefined);
	const store = keyStore(t);
	const { get } = await start(t, { store: { ...store, enabledGuilds: () => { throw new Error('disk I/O error'); } } });
	assert.equal((await get('/healthz')).status, 502);
});

test('browsers get the smaller copy of a file', async (t) => {
	const { get } = await start(t);
	for (const encoding of ['br', 'gzip', 'identity']) {
		const file = await get('/assets/big.js', undefined, { headers: { 'accept-encoding': encoding } });
		assert.equal(file.headers.get('content-encoding'), encoding === 'identity' ? null : encoding);
		assert.match(file.headers.get('content-type'), /javascript/);
		assert.match(file.headers.get('cache-control'), /immutable/);
		assert.match(file.headers.get('vary'), /Accept-Encoding/);
		assert.equal(await file.text(), 'const big = 1;');
	}
});

test('pages, files and their headers', async (t) => {
	const { get } = await start(t);
	const page = await get('/servers/1/voice');
	assert.match(await page.text(), /<title>page/);
	assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
	assert.equal(page.headers.get('x-powered-by'), null);
	assert.match(page.headers.get('strict-transport-security'), /max-age/);
	assert.equal(page.headers.get('cache-control'), 'no-cache');
	assert.match((await get('/assets/app.js')).headers.get('cache-control'), /immutable/);
	// An old page asking for a file of an earlier version must not get HTML as a script.
	assert.equal((await get('/assets/old.js')).status, 404);
	assert.equal((await get('/api/nothing')).status, 404);
	assert.equal((await get('/api/me')).headers.get('cache-control'), 'no-store');
	for (const url of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json']) assert.doesNotMatch(await (await get(url)).text(), /"dependencies"/);
});

test('Discord: the code is exchanged with the secret in the header, and a refusal of the token is told apart', async () => {
	const seen = [];
	const answers = [
		{ access_token: 't', expires_in: 60, scope: 'identify guilds' },
		{ access_token: 't', expires_in: 60, scope: 'identify' },
	];
	const discord = createDiscord({
		clientId: '1', clientSecret: 's', redirectUri: 'https://bot.test/auth/callback',
		request: async (url, init) => {
			seen.push({ url, init });
			return url.endsWith('/token') ? Response.json(answers.shift()) : new Response('', { status: 401 });
		},
	});
	assert.equal((await discord.exchange('abc')).token, 't');
	assert.equal(seen[0].init.headers.Authorization, `Basic ${Buffer.from('1:s').toString('base64')}`);
	assert.equal(seen[0].init.body.get('redirect_uri'), 'https://bot.test/auth/callback');
	await assert.rejects(discord.exchange('abc'), /no access to the server list/);
	await assert.rejects(discord.guilds('t'), SignedOut);
	const url = new URL(discord.authorizeUrl('st'));
	assert.equal(url.searchParams.get('scope'), 'identify guilds');
	assert.equal(url.searchParams.get('state'), 'st');
});
