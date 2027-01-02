const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
// Everything set up: all commands are offered (test/setup.test.js has the opposite).
for (const name of ['ADMIN_API_URL', 'ADMIN_API_TOKEN', 'BINANCE_API_KEY', 'BINANCE_SECRET', 'FEEDBACK_WEBHOOK_SECRET']) process.env[name] = 'test';
process.env.STATS_MEMBERS_INTENT = 'false';
process.env.STATS_PRESENCE_INTENT = 'false';
process.env.LOGGER_CONTENT_INTENT = 'false';
process.env.LOGGER_MEMBERS_INTENT = 'false';
process.env.FEEDBACK_WEBHOOK_URL = 'https://openbot.test/hook';
const { GatewayIntentBits, Partials } = require('discord.js');
const { createHost } = require('../host/createHost.ts');
const { collectCommands, host } = require('../host/collectCommands.ts');
const { getFeature } = require('../services/botReport.ts');

const baseline = {
	'anime global': 'd69703e521e2a8912437b7985179c71792338d1083650183d087c5c30d0f1a02',
	'auto-parse global': 'e2d62d17f8427b74c8ea08e6fb5917c07e66601dda6bb7915758e089fb585856',
	'logger global': 'fee80e1548ed39803d9d2aa30457cb05adebc98f2f64338087c7f7497566b1e9',
	'movie global': 'b0921501cbc6c026f7e3aabe44ae3673f4828c0bff213c0b6226ed3695881758',
	'owner global': '5a0832fa1b1e9a75936aa6fcf69ad0cffbc4569ef78186a13706cb2d30ee1e73',
	'解析链接 global': '5d2d4aed6a951729832b9c78779ae9e6fbb75daca25fb89b64fd42a39a950bc2',
	'ping guild': '5bd59c560cf15c5c7cec24ddea6ccb08cf49a0d060b61389875b6f79e6f23cef',
	'portfolio guild': 'a2ee511b43666bb333eca42226e740f1db062625ea3d401bf92842e702d12222',
	'回报 bot 问题 global': '92e0c5c787e36ea1491cd28bc69650cd1eb5298a524cfe510ede88d4029057a6',
	'report global': '5b62ce2dc5cef3116a117e1ec473e385bac37d5b9561f97a6cc81c21ab215f46',
	'stats global': 'ef13cfd91745611908de2582c4f419534278fb35dab08b51369a2014405a0eb9',
	'stats-admin global': '10bd6502dd658cdb584fdfa979069ddcc7db81bff3c4a3b7faacfbd56cd302c0',
	'user guild': 'a929a2e545b4d71d346fe542cf057171e2b5a176498bed00982da280fa4cc37c',
	'voice-hub global': '0e796825afbd22aa334209f81056b5f6e447abed96125971a5a009bf02550a86',
	'x global': 'bfaf6327b58b3a2c28e84136c902a4e6612708a3508e72dfa068b8dcc8eff4e9',
};

test('command names, scopes and serialized definitions match the original registry', () => {
	const { commands } = collectCommands();
	const key = (command) => `${command.data.name} ${command.global === true ? 'global' : 'guild'}`;
	assert.deepEqual(commands.map(key).sort(), Object.keys(baseline).sort());
	for (const command of commands) {
		const hash = createHash('sha256').update(JSON.stringify(command.data.toJSON())).digest('hex');
		assert.equal(hash, baseline[key(command)], key(command));
	}
});

test('ping works as a guild command and the loaded plugins add no privileged intents', async () => {
	const loaded = collectCommands();
	assert.equal(loaded.host, host);
	assert.deepEqual([...new Set(host.intents)], [GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildModeration]);
	assert.deepEqual(host.partials, [Partials.Message, Partials.GuildMember]);
	const ping = loaded.commands.find((command) => command.data.name === 'ping');
	const replies = [];
	await ping.execute({ reply: async (text) => replies.push(text) });
	assert.deepEqual(replies, ['Pong!']);
});

test('report routes handle the button and modal but leave magnet buttons alone', async (t) => {
	const feature = getFeature();
	const handleButton = t.mock.method(feature, 'handleButton', async () => undefined);
	const handleModal = t.mock.method(feature, 'handleModalSubmit', async () => undefined);
	const button = { isButton: () => true, isModalSubmit: () => false, customId: 'fb:open' };
	const modal = { isButton: () => false, isModalSubmit: () => true, customId: 'fb:m:btn:123' };

	assert.equal(await host.dispatch(button), true);
	assert.equal(await host.dispatch(modal), true);
	assert.equal(await host.dispatch({ ...button, customId: 'magnet:confirm' }), false);
	assert.deepEqual(handleButton.mock.calls.map((call) => call.arguments), [[button]]);
	assert.deepEqual(handleModal.mock.calls.map((call) => call.arguments), [[modal]]);
});

test('a disabled plugin contributes nothing', async () => {
	const off = {
		id: 'off',
		enabled: () => false,
		commands: [{ data: { name: 'off' } }],
		intents: [1],
		onReady: () => { throw new Error('should not run'); },
		interactions: [{ match: () => true, handle: () => undefined }],
	};
	const disabled = createHost([off]);
	assert.deepEqual(disabled.commands, []);
	assert.deepEqual(disabled.intents, []);
	assert.ok(!disabled.onReady.includes(off.onReady));
	assert.equal(await disabled.dispatch({}), false);
});

test('dispatch awaits the first matching handler and propagates unhandled errors', async () => {
	const failure = new Error('handler failed');
	const route = {
		match: () => true,
		async handle() {
			throw failure;
		},
	};
	const errors = [];
	const first = { ...route, onError: (error) => errors.push(error) };
	const withRecovery = createHost([{ id: 'test', interactions: [first, route] }]);
	assert.equal(await withRecovery.dispatch({}), true);
	assert.deepEqual(errors, [failure]);

	const withoutRecovery = createHost([{ id: 'test', interactions: [route] }]);
	await assert.rejects(withoutRecovery.dispatch({}), failure);
});
