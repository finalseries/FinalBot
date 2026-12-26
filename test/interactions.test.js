const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createInteractionHandler, createRateLimiter } = require('../host/interactions.ts');

function fakeInteraction(overrides = {}) {
	const sent = [];
	return {
		sent,
		commandName: 'demo',
		guildId: 'home',
		user: { id: '1' },
		replied: false,
		deferred: false,
		isAutocomplete: () => false,
		isRepliable: () => true,
		isChatInputCommand: () => true,
		isMessageContextMenuCommand: () => false,
		reply: async (payload) => sent.push(['reply', payload.content]),
		followUp: async (payload) => sent.push(['followUp', payload.content]),
		...overrides,
	};
}

function setup(options = {}) {
	const logged = [];
	const record = (...args) => logged.push(args.join(' '));
	const ran = [];
	const commands = new Map([['demo', { execute: async (interaction) => ran.push(interaction) }]]);
	const handle = createInteractionHandler({ commands, guildId: 'home', dispatch: async () => false, log: { warn: record, error: record }, ...options });
	return { handle, commands, ran, logged };
}

test('runs the command, and nothing else once a plugin handled the interaction', async () => {
	const { handle, ran } = setup();
	const interaction = fakeInteraction();
	await handle(interaction);
	assert.deepEqual(ran, [interaction]);
	assert.deepEqual(interaction.sent, []);

	const taken = setup({ dispatch: async () => true });
	await taken.handle(fakeInteraction());
	assert.equal(taken.ran.length, 0);
});

test('a failing command, route or plugin is logged and the person is told', async () => {
	const fail = async () => {
		throw new Error('boom');
	};
	const command = setup();
	command.commands.set('demo', { execute: fail });
	const component = { isChatInputCommand: () => false };
	const route = setup({ routes: [{ name: 'Pick', match: () => true, handle: fail }] });
	const plugin = setup({ dispatch: fail });
	for (const [{ handle, logged }, interaction, how] of [
		[command, fakeInteraction(), 'reply'],
		[command, fakeInteraction({ deferred: true }), 'followUp'],
		[route, fakeInteraction(component), 'reply'],
		[plugin, fakeInteraction(component), 'reply'],
	]) {
		await handle(interaction);
		assert.equal(interaction.sent.length, 1);
		assert.equal(interaction.sent[0][0], how);
		assert.match(interaction.sent[0][1], /出错/);
		assert.match(logged.at(-1), /boom/);
	}
});

test('an interaction that expired before the error answer does not throw', async () => {
	const { handle, commands, logged } = setup();
	commands.set('demo', { execute: async () => {
		throw new Error('boom');
	} });
	await handle(fakeInteraction({ reply: async () => {
		throw new Error('Unknown interaction');
	} }));
	assert.match(logged.at(-1), /Unknown interaction/);
});

test('an unknown command and a restarting bot are explained', async () => {
	const unknown = fakeInteraction({ commandName: 'gone' });
	await setup().handle(unknown);
	assert.match(unknown.sent[0][1], /更新或移除/);

	const stopping = setup({ isShuttingDown: () => true });
	const interaction = fakeInteraction();
	await stopping.handle(interaction);
	assert.match(interaction.sent[0][1], /重新启动/);
	assert.equal(stopping.ran.length, 0);
});

test('a failing autocomplete is only logged', async () => {
	const { handle, commands, logged } = setup();
	commands.set('demo', { autocomplete: async () => {
		throw new Error('slow admin');
	} });
	const interaction = fakeInteraction({ isAutocomplete: () => true });
	await handle(interaction);
	assert.deepEqual(interaction.sent, []);
	assert.match(logged[0], /slow admin/);
});

test('the rate limit is per person and slides', async () => {
	let time = 0;
	const take = createRateLimiter({ limit: 2, windowMs: 1000, now: () => time });
	assert.equal(take('a'), 0);
	time = 400;
	assert.equal(take('a'), 0);
	assert.equal(take('a'), 600);
	assert.equal(take('b'), 0);
	time = 1001;
	assert.equal(take('a'), 0);

	const { handle, ran } = setup({ take: () => 2500 });
	const interaction = fakeInteraction();
	await handle(interaction);
	assert.equal(ran.length, 0);
	assert.match(interaction.sent[0][1], /3 秒/);
});

test('stale guild commands are refused outside the configured guild, including autocomplete', async () => {
	for (const guildId of ['home', undefined]) {
		const { handle, commands, ran } = setup({ guildId });
		const command = commands.get('demo');
		command.autocomplete = () => ran.push('autocomplete');
		await handle(fakeInteraction({ guildId: 'old' }));
		await handle(fakeInteraction({ guildId: 'old', isAutocomplete: () => true }));
		await handle(fakeInteraction({ guildId: null }));
		assert.deepEqual(ran, []);
		command.global = true;
		const dm = fakeInteraction({ guildId: null });
		await handle(dm);
		assert.deepEqual(ran, [dm]);
	}
});
