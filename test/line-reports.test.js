const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLineReports } = require('../services/lineReports.ts');

const user = { type: 'user', userId: 'one' };
const group = { type: 'group', groupId: 'a', userId: 'one' };
const room = { type: 'room', roomId: 'a', userId: 'one' };
const entry = { url: 'https://example.invalid/link', result: 'busy' };

function setup(profile, enabled = true) {
	const logs = [];
	const client = {
		getProfile: (id) => profile('user', id),
		getGroupMemberProfile: (id, member) => profile('group', id, member),
		getRoomMemberProfile: (id, member) => profile('room', id, member),
	};
	const admin = { adminApiEnabled: enabled, reportParse: (log) => logs.push(log) };
	const reports = createLineReports(client, admin, () => ({ name: 'site' }));
	return { ...reports, logs, client, admin };
}

test('disabled admin skips all LINE log metadata, including group joins', async (t) => {
	const profile = t.mock.fn();
	const { reportParses, reportGroupEvent, logs, client } = setup(profile, false);
	client.getGroupSummary = t.mock.fn();
	client.getGroupMemberCount = t.mock.fn();
	for (const source of [user, group, room]) {
		await reportParses(source, [entry]);
		for (const type of ['join', 'message', 'leave']) await reportGroupEvent({ source, type });
	}
	assert.equal(profile.mock.callCount(), 0);
	assert.equal(client.getGroupSummary.mock.callCount(), 0);
	assert.equal(client.getGroupMemberCount.mock.callCount(), 0);
	assert.deepEqual(logs, []);
});

test('group joins load details and activity leaves that decision to the admin', async (t) => {
	const { reportGroupEvent, client, admin } = setup();
	client.getGroupSummary = t.mock.fn(async () => ({ groupName: 'Group', pictureUrl: 'icon' }));
	client.getGroupMemberCount = t.mock.fn(async () => ({ count: 3 }));
	admin.reportActivity = t.mock.fn();
	admin.reportJoin = t.mock.fn();
	admin.reportLeave = t.mock.fn();
	for (const source of [user, group, room]) await reportGroupEvent({ source, type: 'message' });
	assert.equal(admin.reportActivity.mock.callCount(), 1);
	assert.equal(client.getGroupSummary.mock.callCount(), 0);
	const details = { external_id: 'a', name: 'Group', icon_url: 'icon', member_count: 3 };
	const [platform, id, load] = admin.reportActivity.mock.calls[0].arguments;
	assert.deepEqual([platform, id, await load()], ['line', 'a', details]);
	await reportGroupEvent({ source: group, type: 'join' });
	await reportGroupEvent({ source: group, type: 'leave' });
	assert.deepEqual(admin.reportJoin.mock.calls[0].arguments, ['line', details]);
	assert.deepEqual(admin.reportLeave.mock.calls[0].arguments, ['line', 'a']);
});

test('a slow profile is shared only within one chat and user, preserving every link', async (t) => {
	const gate = Promise.withResolvers();
	const profile = t.mock.fn(async (...args) => {
		await gate.promise;
		return { displayName: args.join('/') };
	});
	const { reportParses, logs } = setup(profile);
	const cases = [
		[user, 'user/one'],
		[group, 'group/a/one'],
		[{ ...group, groupId: 'b' }, 'group/b/one'],
		[{ ...group, userId: 'two' }, 'group/a/two'],
		[room, 'room/a/one'],
		[{ ...room, roomId: 'b' }, 'room/b/one'],
	];
	const pending = [];
	const expected = [];
	for (const [source, name] of cases) {
		for (let i = 0; i < 200; i++) {
			const results = [
				{
					url: `${entry.url}/${name}/${i}`,
					result: 'success',
					file_count: 1,
					duration_ms: i,
				},
				{ ...entry, result: 'failed', error_message: 'offline' },
			];
			pending.push(reportParses({ ...source }, results));
			for (const result of results) {
				expected.push({
					platform: 'line',
					source: 'auto',
					group_external_id: source.groupId ?? null,
					user_external_id: source.userId,
					user_name: name,
					site: 'site',
					...result,
				});
			}
		}
	}
	assert.equal(profile.mock.callCount(), cases.length);
	assert.equal(logs.length, 0);
	gate.resolve();
	await Promise.all(pending);
	assert.deepEqual(logs, expected);
});

test('failed lookups still log every result and only successful names are cached', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: 1000 });
	const profile = t.mock.fn(async () => {
		throw new Error('offline');
	});
	const { reportParses, logs } = setup(profile);
	await Promise.all(Array.from({ length: 40 }, () => reportParses(user, [entry])));
	assert.equal(profile.mock.callCount(), 1);
	assert.equal(logs.length, 40);
	assert.ok(logs.every((log) => log.user_name === null && log.result === 'busy'));
	profile.mock.mockImplementation(async () => ({ displayName: 'Back' }));
	await reportParses(user, [entry]);
	profile.mock.mockImplementation(async () => ({ displayName: 'Renamed' }));
	for (let i = 0; i < 39; i++) await reportParses(user, [entry]);
	assert.equal(profile.mock.callCount(), 2);
	assert.ok(logs.slice(40).every((log) => log.user_name === 'Back'));
	t.mock.timers.tick(10 * 60 * 1000);
	await reportParses(user, [entry]);
	assert.equal(logs.at(-1).user_name, 'Renamed');
	assert.equal(profile.mock.callCount(), 3);
});

test('completed names are bounded and the oldest is evicted first', async (t) => {
	const profile = t.mock.fn(async (_, id) => ({ displayName: id }));
	const { reportParses } = setup(profile);
	const report = (id) => reportParses({ ...user, userId: String(id) }, [entry]);
	for (let i = 0; i <= 1000; i++) await report(i);
	await report(1);
	assert.equal(profile.mock.callCount(), 1001);
	await report(0);
	assert.equal(profile.mock.callCount(), 1002);
});

test('missing user IDs and empty batches need no lookup', async (t) => {
	const profile = t.mock.fn();
	const { reportParses, logs } = setup(profile);
	await reportParses(user, []);
	await reportParses({ type: 'room', roomId: 'a' }, [entry]);
	assert.equal(profile.mock.callCount(), 0);
	assert.equal(logs.length, 1);
	assert.equal(logs[0].user_external_id, null);
	assert.equal(logs[0].user_name, null);
});
