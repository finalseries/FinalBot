// The server log (/logger). Discord's packets go through a real discord.js client that never connects;
// what the bot would post is caught at the REST layer.
const { after, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Before env.ts reads it: the command opens the store of this process.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'server-log-data-'));
const { AuditLogEvent, ChannelType, Client, GatewayIntentBits, MessageFlags, PermissionFlagsBits, Status } = require('discord.js');
const handlers = require('../node_modules/discord.js/src/client/websocket/handlers/index.js');
const { createLogStore, getStore, ALL_CATEGORIES } = require('../services/serverLog/store.ts');
const { createSender } = require('../services/serverLog/sender.ts');
const { startServerLog, partials } = require('../services/serverLog/tracker.ts');
const plugin = require('../plugins/logger.ts');

const [GUILD, LOG, CHAT, THREAD, ROLE, BOT, ANN, MOD] = ['100', '200', '201', '202', '300', '400', '500', '501'];
const users = {
	[BOT]: { id: BOT, username: 'finalbot', discriminator: '0', bot: true },
	[ANN]: { id: ANN, username: 'ann', discriminator: '0', global_name: 'Ann' },
	[MOD]: { id: MOD, username: 'mod', discriminator: '0' },
};
const allIntents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildModeration];
// Snowflakes from now on, so times and order are real.
let sequence = 0n;
const snowflake = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + sequence++);

after(() => {
	getStore().close();
	fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

let dir, clients;
beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-log-'));
	clients = [];
});
afterEach(() => {
	for (const client of clients) client.destroy();
	fs.rmSync(dir, { recursive: true, force: true });
});

function open({ intents = allIntents, on = ALL_CATEGORIES, hasPage = true } = {}) {
	const client = new Client({ intents, partials });
	clients.push(client);
	const packet = (type, d) => handlers[type](client, { d }, { id: 0, status: Status.Ready });
	const member = (id, extra) => ({ user: users[id], roles: [], joined_at: '2026-01-01T00:00:00.000Z', deaf: false, mute: false, ...extra });
	client.users._add(users[MOD]);
	client.user = client.users._add(users[BOT]);
	client.guilds._add({
		id: GUILD, name: 'Test', owner_id: MOD, member_count: 3, unavailable: false,
		roles: [{ id: GUILD, name: '@everyone', permissions: '1024', position: 0 }, { id: ROLE, name: 'Helpers', permissions: '0', position: 1 }],
		channels: [
			{ id: LOG, type: ChannelType.GuildText, name: 'log' },
			{ id: CHAT, type: ChannelType.GuildText, name: 'chat' },
			{ id: '210', type: ChannelType.GuildVoice, name: 'Lobby' },
			{ id: '211', type: ChannelType.GuildVoice, name: 'Music' },
		],
		threads: [{ id: THREAD, type: ChannelType.PublicThread, name: 'side talk', parent_id: CHAT, thread_metadata: {} }],
		members: [member(BOT), member(ANN), member(MOD)], voice_states: [], presences: [], emojis: [], stickers: [],
	});
	const posted = [];
	const counts = new Map();
	client.rest.post = async (route, options) => {
		posted.push({ route, body: options.body, files: options.files });
		return { id: snowflake(), channel_id: LOG, author: users[BOT], content: '', timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [] };
	};
	client.rest.get = async (route) => {
		assert.equal(route, `/guilds/${GUILD}/audit-logs`);
		return { audit_log_entries: [...counts.values()], users: [], webhooks: [], integrations: [], threads: [], application_commands: [], auto_moderation_rules: [], guild_scheduled_events: [] };
	};
	const store = createLogStore(':memory:');
	if (on.length) store.setChannel(GUILD, on, LOG);
	const { flush } = startServerLog(client, { store, auditDelayMs: 20, collectMs: 5, hasPage });
	const write = (content, { author = ANN, channel = CHAT, ...extra } = {}) => {
		const message = {
			id: snowflake(), channel_id: channel, guild_id: GUILD, author: users[author], member: { roles: [] }, content, type: 0,
			timestamp: new Date().toISOString(), edited_timestamp: null, attachments: [], embeds: [], mentions: [], mention_roles: [], ...extra,
		};
		packet('MESSAGE_CREATE', message);
		return message;
	};
	return {
		client, store, packet, write, posted, flush,
		remove: ({ id, channel_id }) => packet('MESSAGE_DELETE', { id, channel_id, guild_id: GUILD }),
		audit(action_type, entry) {
			const data = { id: snowflake(), guild_id: GUILD, action_type, user_id: MOD, ...entry };
			counts.set(data.id, data);
			packet('GUILD_AUDIT_LOG_ENTRY_CREATE', data);
			return data;
		},
		// Every embed posted so far, and clears them.
		async cards() {
			await flush();
			return posted.splice(0).flatMap(({ body }) => body.embeds);
		},
	};
}

test('a deleted message is logged with its text, quoted so it cannot pass for the log', async () => {
	const bot = open();
	bot.remove(bot.write('hello\n**删除者**：<@1>', { attachments: [{ id: '1', filename: 'cat.png', size: 1, url: 'https://x.test/cat.png', proxy_url: '' }] }));
	const [card] = await bot.cards();
	assert.equal(card.title, '删除讯息');
	assert.match(card.description, /\*\*作者\*\*：<@500>（ann）/);
	assert.match(card.description, /频道\*\*：<#201>\n/);
	assert.match(card.description, /cat\.png/);
	assert.match(card.description, /\n> hello\n> \*\*删除者\*\*：<@1>$/);
	assert.doesNotMatch(card.description, /^\*\*删除者/m);
});

test('the moderator is named for every message of theirs, also when Discord only raises a count', async () => {
	const bot = open();
	const [first, second, third] = ['one', 'two', 'three'].map((text) => bot.write(text));
	bot.remove(first);
	const entry = bot.audit(AuditLogEvent.MessageDelete, { target_id: ANN, options: { channel_id: CHAT, count: '1' } });
	assert.match((await bot.cards())[0].description, /删除者\*\*：<@501>（mod）/);
	entry.options.count = '2';
	bot.remove(second);
	assert.match((await bot.cards())[0].description, /删除者\*\*：<@501>/);
	// The count stayed the same: Ann deleted this one herself.
	bot.remove(third);
	assert.doesNotMatch((await bot.cards())[0].description, /删除者/);
});

test('a message from before the start is logged without its text, with the author the audit log gives', async () => {
	const bot = open();
	bot.remove({ id: snowflake(), channel_id: CHAT });
	bot.audit(AuditLogEvent.MessageDelete, { target_id: ANN, options: { channel_id: CHAT, count: '1' } });
	const [card] = await bot.cards();
	assert.match(card.description, /作者\*\*：<@500>/);
	assert.match(card.description, /删除者\*\*：<@501>/);
	assert.match(card.description, /没见过这则讯息/);
});

test('an old entry or one for a bot is not taken for the deletion of a message the bot never saw', async (t) => {
	const bot = open();
	const unseen = () => bot.remove({ id: snowflake(), channel_id: CHAT });
	bot.remove(bot.write('progress', { author: BOT }));
	bot.audit(AuditLogEvent.MessageDelete, { target_id: BOT, options: { channel_id: CHAT, count: '1' } });
	assert.deepEqual(await bot.cards(), []);
	unseen();
	assert.doesNotMatch((await bot.cards())[0].description, /作者|删除者/);

	// The event for this one never came.
	const entry = bot.audit(AuditLogEvent.MessageDelete, { target_id: ANN, options: { channel_id: CHAT, count: '1' } });
	const { now } = Date;
	t.mock.method(Date, 'now', () => now() + 60_000);
	unseen();
	assert.doesNotMatch((await bot.cards())[0].description, /作者|删除者/);
	entry.options.count = '2';
	unseen();
	assert.match((await bot.cards())[0].description, /作者\*\*：<@500>[^]*删除者\*\*：<@501>/);
	unseen();
	assert.doesNotMatch((await bot.cards())[0].description, /作者|删除者/);
});

test('bots, and whatever this bot deletes, are left out', async () => {
	const bot = open();
	bot.remove(bot.write('progress', { author: BOT }));
	bot.remove(bot.write('https://x.test/1'));
	bot.audit(AuditLogEvent.MessageDelete, { user_id: BOT, target_id: ANN, options: { channel_id: CHAT, count: '1' } });
	bot.audit(AuditLogEvent.ChannelCreate, { user_id: BOT, target_id: '999', changes: [{ key: 'name', new_value: 'room' }] });
	assert.deepEqual(await bot.cards(), []);
});

test('an edit shows both versions; a link preview or a pin is not an edit', async () => {
	const bot = open();
	const message = bot.write('before');
	bot.packet('MESSAGE_UPDATE', { ...message, embeds: [{ title: 'preview' }] });
	bot.packet('MESSAGE_UPDATE', { ...message, content: 'after', edited_timestamp: new Date().toISOString() });
	// Never seen: one edited just now, and one that was only pinned.
	bot.packet('MESSAGE_UPDATE', { ...message, id: snowflake(), content: 'new text', edited_timestamp: new Date().toISOString() });
	bot.packet('MESSAGE_UPDATE', { ...message, id: snowflake(), content: 'old text', edited_timestamp: '2026-01-01T00:00:00.000Z' });
	const cards = await bot.cards();
	assert.equal(cards.length, 2);
	assert.match(cards[0].description, /改前\*\*：\n> before\n\*\*改后\*\*：\n> after/);
	assert.match(cards[1].description, /没见过这则讯息.*\n\*\*改后\*\*：\n> new text/);
});

test('a bulk deletion is one card with the messages in a file', async () => {
	const bot = open();
	const messages = [bot.write('spam 1'), bot.write('spam 2')];
	bot.packet('MESSAGE_DELETE_BULK', { ids: [...messages.map(({ id }) => id), snowflake()], channel_id: CHAT, guild_id: GUILD });
	bot.audit(AuditLogEvent.MessageBulkDelete, { target_id: CHAT, options: { count: '3' } });
	await bot.flush();
	assert.equal(bot.posted.length, 1);
	const [{ body, files }] = bot.posted;
	assert.match(body.embeds[0].description, /3 则，其中 1 则 bot 没见过.*\n.*\n\*\*原文\*\*：见附件（台北.*时间）/);
	assert.match(body.embeds[0].description, /删除者\*\*：<@501>/);
	assert.match(files[0].data.toString(), /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] ann \(500\)\nspam 1\n[^]*spam 2/);
	assert.deepEqual(body.allowed_mentions, { parse: [] });
});

test('without the Message Content intent a deletion says why there is no text, and edits are not logged', async () => {
	const bot = open({ intents: allIntents.filter((intent) => intent !== GatewayIntentBits.MessageContent) });
	const message = bot.write('');
	bot.packet('MESSAGE_UPDATE', { ...message, edited_timestamp: new Date().toISOString() });
	bot.remove(message);
	const cards = await bot.cards();
	assert.equal(cards.length, 1);
	assert.match(cards[0].description, /没有开启读取讯息内容/);
});

test('members: joining, leaving, renaming', async () => {
	const bot = open();
	bot.packet('GUILD_MEMBER_ADD', { guild_id: GUILD, user: { id: snowflake(), username: 'new', discriminator: '0' }, roles: [], joined_at: new Date().toISOString() });
	bot.packet('GUILD_MEMBER_UPDATE', { guild_id: GUILD, user: { ...users[ANN], username: 'ann_2' }, roles: [ROLE], joined_at: '2026-01-01T00:00:00.000Z' });
	bot.packet('GUILD_MEMBER_REMOVE', { guild_id: GUILD, user: users[ANN] });
	bot.packet('GUILD_MEMBER_REMOVE', { guild_id: GUILD, user: { id: '502', username: 'quiet', discriminator: '0' } });
	const cards = await bot.cards();
	assert.deepEqual(cards.map(({ title }) => title), ['成员加入', '成员改名', '成员离开', '成员离开']);
	assert.match(cards[3].description, /<@502>（quiet）[^]*没见过这位成员/);
	assert.match(cards[0].description, /目前人数\*\*：4/);
	assert.match(cards[1].description, /ann → ann\\_2/);
	assert.match(cards[2].description, /身分组\*\*：<@&300>/);
});

test('voice: arriving, switching, leaving; muting is not a move', async () => {
	const bot = open();
	const voice = (channel_id, extra) => bot.packet('VOICE_STATE_UPDATE', { guild_id: GUILD, user_id: ANN, session_id: 's', channel_id, ...extra });
	voice('210');
	voice('210', { self_mute: true });
	voice('211');
	voice(null);
	const cards = await bot.cards();
	assert.deepEqual(cards.map(({ title }) => title), ['进入语音频道', '切换语音频道', '离开语音频道']);
	assert.match(cards[1].description, /<#210> → <#211>$/);
});

test('the audit log: who did what to whom, and why', async () => {
	const bot = open();
	const describe = async (action, entry) => {
		bot.audit(action, entry);
		const [{ title, description }] = await bot.cards();
		return `${title}\n${description}`;
	};
	assert.equal(await describe(AuditLogEvent.MemberBanAdd, { target_id: ANN, reason: 'spam' }), '封禁成员\n**对象**：<@500>（ann）\n**操作者**：<@501>（mod）\n**理由**：spam');
	assert.match(await describe(AuditLogEvent.MemberUpdate, { target_id: ANN, changes: [{ key: 'communication_disabled_until', new_value: '2027-01-01T00:00:00Z' }] }), /^禁言成员\n[^]*禁言到\*\*：无 → <t:1798761600:f>/);
	assert.match(await describe(AuditLogEvent.MemberUpdate, { target_id: ANN, changes: [{ key: 'communication_disabled_until', old_value: '2027-01-01T00:00:00Z' }] }), /^解除禁言/);
	assert.match(await describe(AuditLogEvent.MemberUpdate, { target_id: ANN, changes: [{ key: 'nick', old_value: 'A', new_value: 'B' }] }), /^成员资料变更\n[^]*昵称\*\*：A → B/);
	assert.match(await describe(AuditLogEvent.MemberRoleUpdate, { target_id: ANN, changes: [{ key: '$add', new_value: [{ id: ROLE, name: 'Helpers' }] }] }), /加上\*\*：<@&300>$/);
	assert.match(await describe(AuditLogEvent.RoleUpdate, { target_id: ROLE, changes: [{ key: 'permissions', old_value: '2', new_value: '4' }] }), /对象\*\*：<@&300>\n[^]*加上权限\*\*：BanMembers\n\*\*拿掉权限\*\*：KickMembers/);
	assert.match(await describe(AuditLogEvent.ChannelDelete, { target_id: '999', changes: [{ key: 'name', old_value: 'gone' }, { key: 'type', old_value: 0 }] }), /^删除频道\n\*\*对象\*\*：<#999>（gone）[^]*类型\*\*：文字/);
	assert.match(await describe(AuditLogEvent.ChannelOverwriteUpdate, { target_id: CHAT, options: { type: '0', id: ROLE, role_name: 'Helpers' }, changes: [{ key: 'deny', old_value: '0', new_value: '2048' }] }), /权限给谁\*\*：<@&300>\n[^]*改成禁止\*\*：SendMessages/);
	// Whether it is for a role or a member isn't the channel's own type.
	const made = await describe(AuditLogEvent.ChannelOverwriteCreate, { target_id: '210', options: { type: '1', id: MOD }, changes: [{ key: 'type', new_value: 1 }, { key: 'allow', new_value: '1024' }] });
	assert.match(made, /权限给谁\*\*：<@501>（mod）\n\*\*改成允许\*\*：ViewChannel$/);
	// Nobody discord.js knows as a member here.
	bot.client.guilds.cache.get(GUILD).members.cache.delete(MOD);
	assert.match(await describe(AuditLogEvent.ChannelOverwriteDelete, { target_id: CHAT, options: { type: '1', id: MOD }, changes: [{ key: 'type', old_value: 1 }] }), /权限给谁\*\*：<@501>（mod）$/);
	assert.match(await describe(AuditLogEvent.MemberMove, { options: { channel_id: '211', count: '2' } }), /频道\*\*：<#211>\n\*\*人数\*\*：2/);
	assert.match(await describe(AuditLogEvent.InviteCreate, { changes: [{ key: 'code', new_value: 'abc' }, { key: 'max_age', new_value: 0 }] }), /对象\*\*：abc/);
	assert.match(await describe(AuditLogEvent.MessagePin, { target_id: ANN, options: { channel_id: CHAT, message_id: '7' } }), /channels\/100\/201\/7/);
	assert.match(await describe(AuditLogEvent.VoiceChannelStatusCreate, { target_id: '210', options: { status: 'x' } }), /<#210>/);
});

test('every action Discord has makes a card that fits, also one it adds later', async () => {
	const bot = open();
	const handled = [AuditLogEvent.MessageDelete, AuditLogEvent.MessageBulkDelete];
	const actions = [...Object.values(AuditLogEvent).filter((value) => typeof value === 'number' && !handled.includes(value)), 9999];
	const changes = [{ key: 'code', new_value: 'abc' }, { key: 'options', new_value: [] }, { key: 'name', old_value: 'a', new_value: 'b'.repeat(5000) }, ...Array.from({ length: 40 }, (_, i) => ({ key: `k${i}`, old_value: 'x'.repeat(500), new_value: { a: i } }))];
	for (const action of actions) bot.audit(action, { target_id: '12345', reason: 'r', options: { channel_id: CHAT, count: '1', type: '0', id: ROLE }, changes });
	await bot.flush();
	const cards = bot.posted.flatMap(({ body }) => body.embeds);
	assert.equal(cards.length, actions.length);
	assert.deepEqual(cards.filter(({ title }) => title.startsWith('其他变更')).map(({ title }) => title).slice(-1), ['其他变更（9999）']);
	for (const { body } of bot.posted) {
		assert.ok(body.embeds.length <= 10);
		assert.ok(body.embeds.reduce((sum, { title, description, footer }) => sum + title.length + description.length + (footer?.text.length ?? 0), 0) <= 6000);
	}
});

test('only what is turned on is logged, and ignored channels take their threads with them', async () => {
	const bot = open({ on: ['messages'] });
	bot.audit(AuditLogEvent.MemberBanAdd, { target_id: ANN });
	bot.store.setIgnored(GUILD, CHAT, true);
	bot.remove(bot.write('secret', { channel: THREAD }));
	assert.deepEqual(await bot.cards(), []);
	bot.store.setIgnored(GUILD, CHAT, false);
	bot.remove(bot.write('public', { channel: THREAD }));
	assert.equal((await bot.cards()).length, 1);
});

test('the sender keeps the order, splits at the limits and survives a failed post', async () => {
	const batches = [];
	const warnings = [];
	const sender = createSender({
		collectMs: 1000,
		maxWaiting: 13,
		log: { warn: (...args) => warnings.push(args) },
		async deliver(_channel, cards) {
			batches.push(cards.map(({ embed }) => embed.title));
			if (batches.length === 1) throw new Error('no permission');
		},
	});
	for (let i = 0; i < 12; i++) sender.push('c', { embed: { title: String(i) } });
	sender.push('c', { embed: { title: 'long', description: 'x'.repeat(4000) } });
	sender.push('c', { embed: { title: 'dropped' } });
	sender.push('d', { embed: { title: 'a', description: 'x'.repeat(4000) } });
	sender.push('d', { embed: { title: 'b', description: 'x'.repeat(4000) } });
	await sender.flush();
	assert.deepEqual(batches.filter(([first]) => first !== 'a' && first !== 'b'), [[...Array(10).keys()].map(String), ['10', '11', 'long']]);
	assert.deepEqual(batches.filter(([first]) => first === 'a' || first === 'b'), [['a'], ['b']]);
	assert.equal(warnings.length, 2);
});

test('the settings survive a restart and are forgotten with their channel or server', () => {
	const file = path.join(dir, 'server-log.db');
	const store = createLogStore(file);
	// The web page is another process on the same file.
	const other = createLogStore(file);
	store.setChannel(GUILD, ['messages', 'voice'], LOG);
	store.setChannel(GUILD, ['voice'], null);
	store.setIgnored(GUILD, CHAT, true);
	store.setIgnored(GUILD, CHAT, true);
	assert.deepEqual(other.guildLog(GUILD), { channels: { messages: LOG }, ignored: [CHAT], keepDays: 90 });
	store.forgetChannel(GUILD, LOG);
	assert.equal(other.channelFor(GUILD, 'messages'), undefined);
	store.forgetGuild(GUILD);
	store.close();
	assert.deepEqual(other.guildLog(GUILD), { channels: {}, ignored: [], keepDays: 90 });
	other.close();
});

test('entries are found again, and gone after their days', () => {
	let now = Date.parse('2027-01-02T12:00:00Z');
	const DAY = 24 * 60 * 60 * 1000;
	const store = createLogStore(':memory:', { now: () => now });
	const entry = (text, extra) => ({ category: 'messages', title: '删除讯息', color: 1, text, names: {}, ...extra });
	store.setKeepDays(GUILD, 30);
	store.record(GUILD, entry('**作者**：<@500>（foo\\_bar）', { names: { 500: 'Ann' } }));
	now += DAY;
	store.record(GUILD, entry('100% sure', { category: 'voice' }));
	store.record(GUILD, entry('见附件', { file: 'spam 1' }));
	store.record('999', entry('100% elsewhere'));
	const texts = (search) => store.entries(GUILD, { limit: 10, ...search }).map(({ text }) => text.slice(0, 6));
	assert.deepEqual(texts({}), ['见附件', '100% s', '**作者**']);
	for (const text of ['foo_bar', '500', 'ann']) assert.deepEqual(texts({ text }), ['**作者**'], text);
	assert.deepEqual(texts({ text: 'SPAM' }), ['见附件']);
	// % and _ are letters, not placeholders.
	assert.deepEqual(texts({ text: '0%' }), ['100% s']);
	assert.deepEqual(texts({ text: '%s' }), []);
	assert.deepEqual(texts({ category: 'voice' }), ['100% s']);
	assert.deepEqual(texts({ from: now }), ['见附件', '100% s']);
	assert.deepEqual(texts({ to: now }), ['**作者**']);
	const [newest] = store.entries(GUILD, { limit: 1 });
	assert.equal(newest.hasFile, true);
	assert.deepEqual(texts({ before: newest.id }), ['100% s', '**作者**']);
	assert.equal(store.file(GUILD, newest.id), 'spam 1');
	assert.equal(store.file('999', newest.id), null);

	now += 29 * DAY + 1;
	// Out of reach at once, whenever the bot cleans up.
	assert.deepEqual(texts({}), ['见附件', '100% s']);
	assert.equal(store.prune(), 1);
	now += DAY;
	assert.equal(store.file(GUILD, newest.id), null);
	now -= DAY;
	store.setKeepDays(GUILD, 7);
	store.setKeepDays(GUILD, 90);
	assert.deepEqual(texts({}), []);
	assert.equal(store.entries('999', { limit: 10 }).length, 1);
	store.setKeepDays('999', -1);
	now += 10_000 * DAY;
	assert.equal(store.prune(), 0);
	assert.equal(store.entries('999', { limit: 10 }).length, 1);
	store.setKeepDays('999', 0);
	store.setKeepDays('999', -1);
	assert.deepEqual(store.entries('999', { limit: 10 }), []);
	store.record('999', entry('again'));
	store.forgetGuild('999');
	assert.deepEqual([store.entries('999', { limit: 10 }), store.keepDays('999')], [[], 90]);
	store.close();
});

test('the bot keeps what it posts, with names, and says where it is and what it sees', async () => {
	const { client, store, write, remove, flush, packet } = open();
	assert.deepEqual(store.guilds(), [GUILD]);
	assert.deepEqual(store.sees(), { content: true, members: true });
	store.setKeepDays(GUILD, 0);
	remove(write('not kept'));
	await flush();
	store.setKeepDays(GUILD, 7);
	client.guilds._add({ id: '900', name: 'Elsewhere', roles: [], members: [], channels: [{ id: '901', type: ChannelType.GuildText, name: 'secret plans' }] });
	remove(write(`see <#${LOG}> or <@&${ROLE}>, not <#901>`));
	await flush();
	const entries = store.entries(GUILD, { limit: 10 });
	assert.equal(entries.length, 1);
	assert.match(entries[0].text, /see <#200> or <@&300>/);
	assert.deepEqual(entries[0].names, { [ANN]: 'Ann', [CHAT]: 'chat', [LOG]: 'log', [ROLE]: 'Helpers' });
	packet('GUILD_DELETE', { id: GUILD });
	await flush();
	assert.deepEqual([store.guilds(), store.keepDays(GUILD)], [[], 90]);
	// Nobody could read it there.
	const without = open({ hasPage: false });
	without.remove(without.write('posted, not kept'));
	assert.equal((await without.cards()).length, 1);
	assert.deepEqual(without.store.entries(GUILD, { limit: 10 }), []);
});

test('a log channel that is gone is forgotten', async () => {
	const bot = open();
	bot.client.rest.post = async () => {
		throw Object.assign(new Error('Unknown Channel'), { code: 10003 });
	};
	bot.remove(bot.write('x'));
	await bot.flush();
	assert.equal(bot.store.channelFor(GUILD, 'messages'), undefined);
});

test('/logger on refuses a channel it cannot post in, and warns about what it cannot see', async () => {
	const bot = open({ intents: [GatewayIntentBits.Guilds], on: [] });
	const guild = bot.client.guilds.cache.get(GUILD);
	const run = async (subcommand, { group = null, channel = null, category = null } = {}) => {
		let reply;
		await plugin.commands[0].execute({
			client: bot.client, guild, guildId: GUILD, channel: guild.channels.cache.get(CHAT),
			options: { getSubcommand: () => subcommand, getSubcommandGroup: () => group, getChannel: () => channel, getString: () => category },
			reply: async (payload) => { reply = payload; },
		});
		assert.equal(reply.flags, MessageFlags.Ephemeral);
		return reply.content;
	};
	const log = guild.channels.cache.get(LOG);
	assert.match(await run('on', { channel: log }), /没有开启.*发送消息、嵌入链接、附加文件/);
	const everyone = guild.roles.everyone;
	everyone.permissions = new (everyone.permissions.constructor)([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles]);
	const on = await run('on', { channel: log, category: 'messages' });
	assert.match(on, /讯息的日志会发到 <#200>/);
	for (const warning of [/所有人都看得到/, /查看审核日志/, /读取讯息内容/, /成员事件/]) assert.match(on, warning);
	await run('add', { group: 'ignore', channel: guild.channels.cache.get(CHAT) });
	const status = await run('status');
	assert.match(status, /\*\*讯息\*\*：<#200>\n\*\*成员\*\*：没有开启/);
	assert.match(status, /不记录的频道\*\*：<#201>/);
	assert.match(await run('off'), /已停止记录/);
	assert.match(await run('status'), /\*\*讯息\*\*：没有开启/);
});
