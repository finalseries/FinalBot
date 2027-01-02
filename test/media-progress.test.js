const { test, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Events, MessageFlags } = require('discord.js');
const { onMessageCreate } = require('../host/messages.ts');
const media = require('../services/media.ts');
const admin = require('../services/adminApi.ts');

const downloads = [];
const reports = [];
let download;
mock.method(media, 'downloadMedia', (url) => {
	downloads.push(url);
	return download(url);
});
mock.method(admin, 'reportParse', (entry) => reports.push(entry));
mock.method(admin, 'withLogSite', (site, fn) => fn());

const { autoParseMessage } = require('../services/mediaPost.ts');
const slash = require('../commands/utility/x.ts');
const menu = require('../commands/utility/parse-link.ts');

const video = 'https://vt.tiktok.com/Example/';
const tracked = 'https://vt.tiktok.com/Example?utm_source=share';
const short = 'https://youtu.be/abcdefghijk';
const long = 'https://www.youtube.com/watch?v=abcdefghijk&feature=share';
const result = {
	author: '',
	compressed: false,
	files: [{ path: '/tmp/video.mp4', name: 'video.mp4' }],
	text: '',
	log: { info: () => undefined, warn: () => undefined },
	cleanup: async () => undefined,
};

beforeEach((t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	downloads.length = 0;
	reports.length = 0;
	download = async () => result;
});

let nextId = 0;
function source(content = video, channelId = 'channel') {
	const events = [];
	const message = {
		id: String(++nextId),
		events,
		content,
		channelId,
		guildId: 'guild',
		guild: { id: 'guild' },
		author: { id: 'user' },
		deletable: true,
		delete: async () => events.push('deleted'),
		react: async (emoji) => {
			events.push(emoji);
			return { users: { remove: async (...args) => events.push(['removed', ...args]) } };
		},
		reply: async () => {
			events.push('reply');
			return { edit: async (payload) => events.push(payload) };
		},
	};
	message.channel = { messages: { cache: new Map([[message.id, message]]) } };
	return message;
}

test('a replay after the download reservation ends cannot parse the link again', async () => {
	const client = new EventEmitter();
	const original = source();
	const posts = [];
	onMessageCreate(client, (message) => posts.push(autoParseMessage(message)));
	client.emit(Events.MessageCreate, original);
	await Promise.all(posts);
	client.emit(Events.MessageCreate, { ...original });
	await Promise.all(posts);
	assert.deepEqual(downloads, [video]);
	assert.equal(original.events.filter((event) => event === 'deleted').length, 1);
});

test('a slow upload only deletes an evicted source if it can verify the original is unchanged', async () => {
	for (const change of [null, { content: short }, { editedTimestamp: 42 }, { deletable: false }, 'offline']) {
		const original = source();
		const gate = Promise.withResolvers();
		download = () => gate.promise;
		const pending = autoParseMessage(original);
		const messages = original.channel.messages;
		messages.cache.clear();
		let fetched;
		messages.fetch = async (options) => {
			fetched = options;
			if (change === 'offline') throw new Error('disconnected');
			return { ...original, ...change };
		};
		gate.resolve(result);
		await pending;
		assert.deepEqual(fetched, { message: original.id, force: true, cache: false });
		assert.equal(original.events.includes('deleted'), change === null);
	}
});

function command(url = video, channelId = 'channel', targetMessage) {
	const replies = [];
	const edits = [];
	return {
		channelId,
		targetMessage,
		user: { id: 'other' },
		options: { getString: () => url },
		replies,
		edits,
		reply: async (payload) => replies.push(payload),
		followUp: async (payload) => replies.push(payload),
		editReply: async (payload) => edits.push(payload),
	};
}

test('slow auto-parse reacts at 5s, suppresses a repost at 45s and accepts a later one', async (t) => {
	const gate = Promise.withResolvers();
	download = () => gate.promise;
	const original = source();
	const first = autoParseMessage(original);
	// Same tick, before the initial reply has even resolved.
	const duplicate = source();
	await autoParseMessage(duplicate);
	assert.deepEqual(duplicate.events, []);
	t.mock.timers.tick(4999);
	assert.deepEqual(original.events, ['reply']);
	t.mock.timers.tick(1);
	assert.deepEqual(original.events, ['reply', '⏳']);
	t.mock.timers.tick(40000);
	const repost = source(tracked);
	await autoParseMessage(repost);
	assert.deepEqual(repost.events, []);
	assert.deepEqual(downloads, [video]);
	gate.resolve(result);
	await first;
	assert.equal(original.events.filter((event) => event.files).length, 1);
	assert.deepEqual(original.events.slice(-2), [['removed'], 'deleted']);
	const fast = source(tracked);
	await autoParseMessage(fast);
	t.mock.timers.tick(5000);
	assert.equal(fast.events.includes('⏳'), false);
	assert.deepEqual(downloads, [video, tracked]);
});

test('auto, menu and /x share reservations through upload, scoped to the actual channel', async (t) => {
	const uploading = Promise.withResolvers();
	const finish = Promise.withResolvers();
	const target = source(short);
	const interaction = command(short, 'channel', target);
	interaction.editReply = async (payload) => {
		if (!payload.files) return;
		uploading.resolve();
		await finish.promise;
	};
	const first = menu.execute(interaction);
	assert.equal(await Promise.race([uploading.promise.then(() => true), first.then(() => false)]), true, 'upload never started');
	t.mock.timers.tick(5000);
	assert.deepEqual(target.events, ['⏳']);
	const duplicate = command(long);
	await slash.execute(duplicate);
	assert.equal(duplicate.replies[0].flags, MessageFlags.Ephemeral);
	assert.match(duplicate.replies[0].content, /处理中/);
	assert.deepEqual(duplicate.edits, []);
	const auto = source(long);
	await autoParseMessage(auto);
	assert.deepEqual(auto.events, []);
	await slash.execute(command(long, 'other-channel'));
	assert.deepEqual(downloads, [short, long]);
	finish.resolve();
	await first;
	assert.deepEqual(target.events, ['⏳', ['removed']]);
});

test('DM slash commands deduplicate without a source message, including raw menu targets', async (t) => {
	const gate = Promise.withResolvers();
	download = () => gate.promise;
	const first = slash.execute(command(video, 'dm'));
	const duplicate = command(video, 'dm', { content: tracked });
	await menu.execute(duplicate);
	assert.equal(duplicate.replies[0].flags, MessageFlags.Ephemeral);
	const second = menu.execute(command(video, 'other-dm', { content: tracked }));
	t.mock.timers.tick(5000);
	gate.resolve(result);
	await Promise.all([first, second]);
	assert.deepEqual(downloads, [video, tracked]);
});

test('failure keeps the source, existing failure reply and log, then releases the URL', async (t) => {
	download = async () => {
		t.mock.timers.tick(5000);
		throw new Error('download failed');
	};
	const original = source();
	await autoParseMessage(original);
	assert.deepEqual(original.events.slice(0, 2), ['reply', '⏳']);
	assert.match(original.events[2].content, /解析失败/);
	assert.deepEqual(original.events.at(-1), ['removed']);
	assert.equal(original.events.includes('deleted'), false);
	assert.equal(reports[0].result, 'failed');
	download = async () => result;
	await autoParseMessage(source());
	assert.deepEqual(downloads, [video, video]);
});

test('late or denied reactions cannot delay or fail a post', async (t) => {
	download = async () => {
		t.mock.timers.tick(5000);
		return result;
	};
	const gate = Promise.withResolvers();
	const original = source();
	original.react = () => gate.promise;
	await autoParseMessage(original);
	assert.equal(original.events.at(-1), 'deleted');
	const removed = Promise.withResolvers();
	gate.resolve({
		users: {
			remove: async () => {
				removed.resolve();
				throw new Error('message gone');
			},
		},
	});
	await removed.promise;
	const denied = source();
	denied.react = async () => {
		throw new Error('missing permission');
	};
	await autoParseMessage(denied);
	assert.equal(denied.events.at(-1), 'deleted');
	assert.deepEqual(
		reports.map((entry) => entry.result),
		['success', 'success'],
	);
});

test('queued URLs are reserved up front and skipped URLs never authorize deletion', async () => {
	const gate = Promise.withResolvers();
	download = (url) => (url === video ? gate.promise : result);
	const original = source(`${video} ${short}`);
	const first = autoParseMessage(original);
	const photo = 'https://www.facebook.com/photo/?fbid=123';
	const mixed = source(`${long} ${photo}`);
	await autoParseMessage(mixed);
	assert.deepEqual(downloads, [video, photo]);
	assert.equal(mixed.events.includes('deleted'), false);
	const partial = command(video, 'channel', source(`${long} ${photo}`));
	await menu.execute(partial);
	assert.equal(partial.replies.length, 1);
	assert.equal(partial.edits.at(-1).message, '@original');
	gate.resolve(result);
	await first;
	assert.deepEqual(downloads, [video, photo, photo, short]);
	assert.equal(original.events.at(-1), 'deleted');
});

test('aborted interaction releases both current and queued URLs', async () => {
	const target = source(`${video} ${short}`);
	const broken = command(video, 'channel', target);
	broken.reply = async () => {
		throw new Error('interaction expired');
	};
	await assert.rejects(menu.execute(broken), /interaction expired/);
	await autoParseMessage(target);
	assert.deepEqual(downloads, [video, short]);
});

test('completed links can run again while a later link still needs the same reaction', async (t) => {
	const second = Promise.withResolvers();
	const finish = Promise.withResolvers();
	download = async (url) => {
		if (url === short) {
			second.resolve();
			await finish.promise;
			throw new Error('second link failed');
		}
		if (downloads.length === 3) t.mock.timers.tick(5000);
		return result;
	};
	const original = source(`${video} ${short}`);
	original.id = 'same-message';
	const first = autoParseMessage(original);
	assert.equal(await Promise.race([second.promise.then(() => true), first.then(() => false)]), true, 'second upload never started');
	t.mock.timers.tick(5000);
	await menu.execute(command(video, 'channel', { ...original }));
	assert.deepEqual(downloads, [video, short, video]);
	assert.equal(original.events.filter((event) => event === '⏳').length, 1);
	assert.equal(original.events.at(-1), '⏳');
	finish.resolve();
	await first;
	assert.deepEqual(original.events.at(-1), ['removed']);
	assert.equal(original.events.includes('deleted'), false);
});

test('distinct photo ids survive normalization and text or excess links prevent deletion', async () => {
	const photos = [1, 2, 3, 4].map((id) => `https://www.facebook.com/photo/?fbid=${id}`);
	const excess = source(photos.join(' '));
	await autoParseMessage(excess);
	assert.deepEqual(downloads, photos.slice(0, 3));
	assert.equal(excess.events.includes('deleted'), false);
	const text = source(`Look ${video}`);
	await autoParseMessage(text);
	assert.equal(text.events.includes('deleted'), false);
	for (const content of [video + '<@123456789012345678>', Array(4).fill(video).join(' '), '<' + video + '><' + short + '>']) {
		const original = source(content);
		await autoParseMessage(original);
		assert.equal(original.events.includes('deleted'), false, content);
	}
	const wrapped = source('<' + video + '>');
	await autoParseMessage(wrapped);
	assert.equal(wrapped.events.at(-1), 'deleted');
});
