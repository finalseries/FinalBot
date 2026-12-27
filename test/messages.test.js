const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, Client, Events, Options } = require('discord.js');
const { makeCache, onMessageCreate } = require('../host/messages.ts');

// Exercise discord.js's own gateway actions, without login or a REST connection.
function fixture(t) {
	const client = new Client({ intents: [], makeCache });
	t.after(() => client.destroy());
	client.user = { id: '200000000000000000' };
	const guild = client.guilds._add({
		id: '100000000000000000',
		name: 'test',
		roles: [],
		channels: [],
		emojis: [],
		stickers: [],
		features: [],
		unavailable: false,
	});
	const addChannel = (id = '300000000000000000') =>
		client.channels._add(
			{ id, guild_id: guild.id, type: ChannelType.GuildText, name: 'test' },
			guild,
		);
	const channel = addChannel();
	const author = { id: '400000000000000000', username: 'user', discriminator: '0', avatar: null };
	const data = (n, target = channel) => ({
		id: String(500000000000000000n + BigInt(n)),
		channel_id: target.id,
		guild_id: target.guildId,
		author,
		content: String(n),
		type: 0,
		mentions: [],
		mention_roles: [],
		attachments: [],
		embeds: [],
	});
	const send = (n, target) => client.actions.MessageCreate.handle(data(n, target)).message;
	return { client, channel, addChannel, author, data, send };
}

test('three consumers share one 200-create window per channel across resume', (t) => {
	const { client, channel, addChannel, send } = fixture(t);
	const counts = [0, 0, 0];
	for (const i of counts.keys()) onMessageCreate(client, () => counts[i]++);
	for (let i = 0; i < 220; i++) send(i);
	assert.equal(channel.messages.cache.size, 8);
	client.emit(Events.ShardReconnecting, 0);
	send(219);
	send(190);
	client.emit(Events.ShardResume, 0, 2);
	send(20);
	assert.deepEqual(counts, [220, 220, 220]);
	send(19);
	assert.deepEqual(counts, [221, 221, 221]);
	const other = addChannel('300000000000000001');
	send(190, other);
	send(190);
	assert.deepEqual(counts, [222, 222, 222]);
	client.actions.ChannelDelete.handle({ id: channel.id });
	assert.equal(send(190), undefined);
	send(190, addChannel());
	assert.deepEqual(counts, [223, 223, 223]);
});

test('DM cards keep the default cache and fetching an older card stays local', async (t) => {
	const { client, author, send } = fixture(t);
	const dm = client.channels._add({
		id: '300000000000000002',
		type: ChannelType.DM,
		recipients: [author],
	});
	t.mock.method(client.rest, 'get', () => assert.fail('unexpected REST request'));
	const card = send(0, dm);
	for (let i = 1; i < 200; i++) send(i, dm);
	assert.equal(dm.messages.cache.size, Options.DefaultMakeCacheSettings.MessageManager);
	assert.equal(await dm.messages.fetch(card.id), card);
});

test('a slow reply, status edit and delete still use the right IDs after eviction', async (t) => {
	const { client, channel, send, data } = fixture(t);
	const original = send(0);
	const status = data(100);
	const gate = Promise.withResolvers();
	const post = t.mock.method(client.rest, 'post', () => gate.promise);
	const patch = t.mock.method(client.rest, 'patch', async () => ({ ...status, content: 'done' }));
	const remove = t.mock.method(client.rest, 'delete', async () => undefined);
	const reply = original.reply('pending');
	for (let i = 1; i <= 30; i++) send(i);
	assert.equal(channel.messages.cache.has(original.id), false);
	gate.resolve(status);
	const message = await reply;
	assert.equal(post.mock.calls[0].arguments[1].body.message_reference.message_id, original.id);
	for (let i = 31; i <= 60; i++) send(i);
	assert.equal(channel.messages.cache.has(message.id), false);
	assert.equal((await message.edit('done')).content, 'done');
	await original.delete();
	const route = '/channels/' + channel.id + '/messages/';
	assert.equal(patch.mock.calls[0].arguments[0], route + status.id);
	assert.equal(remove.mock.calls[0].arguments[0], route + original.id);
});
