// `npm run web:sample`: the web page with made-up servers and numbers on http://localhost:8790. No Discord,
// no token, nothing kept. "Sign in" goes straight through. Also what scripts/web-smoke.ts looks at.
const path: typeof import('node:path') = require('node:path');
const { createStore }: import('../services/stats/store.ts').Api = require('../services/stats/store.ts');
const { NEEDED }: import('../services/serverLog/permissions.ts').Api = require('../services/serverLog/permissions.ts');
const { ALL_CATEGORIES, createLogStore }: import('../services/serverLog/store.ts').Api = require('../services/serverLog/store.ts');
const { COLORS, lines, person, place, quote, when }: import('../services/serverLog/text.ts').Api = require('../services/serverLog/text.ts');
const { createApi }: import('../services/web/api.ts').Api = require('../services/web/api.ts');
const { createWebApp }: import('../services/web/app.ts').Api = require('../services/web/app.ts');
const { createServerLog }: import('../services/web/serverLog.ts').Api = require('../services/web/serverLog.ts');
import type { Category } from '../services/serverLog/store.ts';

const HOURS = 90 * 24;
const PEOPLE = ['小鱼', 'Kira', '阿明', 'moonlight', '一个名字特别特别长长长长长长长长长长长长长长长的人', 'Tofu', '老王', 'rin', 'Peko', '橘子', 'zero', '阿花'];
const CHANNELS = ['一般聊天', '游戏', '贴图', '动漫', '工作人员', 'bot-指令'];
const GAMES = ['Minecraft', 'Dota 2', 'VALORANT', 'Stardew Valley', '原神', 'Chess', 'Terraria', 'Factorio'];
const HOUR_MS = 60 * 60 * 1000;
const guild = (digit: number, name: string, seesAll = true) => ({ id: `10000000000000000${digit}`, name, icon: null, seesAll });
const GUILDS = [guild(1, '周末开黑俱乐部', false), guild(2, 'Anime Corner'), guild(3, '刚开启统计的服务器'), guild(4, '只用日志的服务器')];
const STATS = GUILDS.slice(0, 3);

// The same numbers at every start.
function random(seed: number) {
	const x = Math.sin(seed * 99.7) * 43758.5;
	return x - Math.floor(x);
}

const POST = NEEDED.reduce((all, [bit]) => all | bit, 0n);
const AUDIT_LOG = 1n << 7n;
const channel = (digit: number, name: string, type: number, parent: number | null, extra = {}) => ({
	id: `20000000000000000${digit}`, name, type, parentId: parent === null ? null : `20000000000000000${parent}`, public: true, visible: true, bot: POST, ...extra,
});
const LOG_CHANNELS = [
	channel(1, '公告', 5, null),
	channel(2, '聊天', 4, null),
	channel(3, '一般聊天', 0, 2),
	channel(4, '贴图', 0, 2),
	channel(5, '语音大厅', 2, 2),
	channel(6, '管理', 4, null, { public: false }),
	channel(7, '服务器日志', 0, 6, { public: false }),
	channel(8, '工作人员', 0, 6, { public: false, bot: 1n << 10n }),
];

// A day of a server that logs everything and keeps it.
function sampleLog() {
	let clock = Date.now();
	const store = createLogStore(':memory:', { now: () => clock });
	const [, , CHAT, PICTURES, LOBBY, , LOG] = LOG_CHANNELS;
	const [FISH, KIRA, MOON] = ['小鱼', 'Kira', 'moonlight'].map((name, i) => ({ id: `30000000000000001${i}`, name, username: ['xiaoyu', 'kira_kira', 'moonlight'][i] }));
	const names = Object.fromEntries([...LOG_CHANNELS, FISH, KIRA, MOON].map(({ id, name }) => [id, name]));
	store.setGuilds(GUILDS.map(({ id }) => id));
	store.setSees(true, false);
	for (const { id } of GUILDS.slice(0, 2)) {
		store.setChannel(id, ALL_CATEGORIES, LOG.id);
		store.setIgnored(id, PICTURES.id, true);
	}
	store.setKeepDays(GUILDS[3].id, 0);
	const entries: [number, Category, string, keyof typeof COLORS, string, string?][] = [
		[2, 'messages', '删除讯息', 'removed', lines([
			['作者', person(FISH.id, FISH)], ['频道', place(CHAT)], ['发送时间', when(clock - 5 * 60_000)], ['删除者', person(MOON.id, MOON)], ['附件', 'screenshot.png'],
			['原文', `\n${quote('有人要一起看新番吗？\n我先占 <#' + LOBBY.id + '>，八点开始', 400)}`],
		])],
		[9, 'messages', '编辑讯息', 'changed', lines([
			['作者', person(KIRA.id, KIRA)], ['频道', place(CHAT)], ['讯息', `https://discord.com/channels/${GUILDS[1].id}/${CHAT.id}/400000000000000001`],
			['改前', `\n${quote('明天七点', 400)}`], ['改后', `\n${quote(`明天八点，见 https://discord.com/channels/${GUILDS[1].id}/${CHAT.id}/400000000000000002`, 400)}`],
		])],
		[14, 'voice', '切换语音频道', 'changed', lines([['成员', person(KIRA.id, KIRA)], ['频道', `${place(LOBBY)} → ${place({ id: '299', name: 'Kira 的频道' }, true)}`]])],
		[40, 'moderation', '禁言成员', 'removed', lines([['对象', person(FISH.id, FISH)], ['操作者', person(MOON.id, MOON)], ['理由', '洗频'], ['禁言到', `无 → ${when(clock + 20 * 60_000)}`]])],
		[41, 'messages', '批量删除讯息', 'removed', lines([['频道', place(CHAT)], ['数量', '12 则'], ['删除者', person(MOON.id, MOON)], ['原文', '见附件（台北标准时间）']]),
			Array.from({ length: 12 }, (_, i) => `[2027-01-02 21:04:${String(i).padStart(2, '0')}] xiaoyu (${FISH.id})\n洗频 ${i + 1}\n`).join('\n')],
		[700, 'members', '成员加入', 'added', lines([['成员', person(FISH.id, FISH)], ['帐号建立于', `${when(clock - 400 * 86_400_000)}（${when(clock - 400 * 86_400_000, 'R')}）`], ['目前人数', '412']])],
		// Anybody can write a time that doesn't exist.
		[1450, 'messages', '删除讯息', 'removed', lines([['作者', person(KIRA.id, KIRA)], ['频道', place(CHAT)], ['原文', `\n${quote('<t:99999999999999:f>', 400)}`]])],
		[1500, 'server', '身分组变更', 'changed', lines([['对象', '<@&500>（版主）'], ['操作者', person(MOON.id, MOON)], ['加上权限', 'ManageMessages、ModerateMembers']])],
	];
	for (let i = 0; i < 60; i++) entries.push([1600 + i * 30, 'voice', i % 2 ? '进入语音频道' : '离开语音频道', i % 2 ? 'added' : 'removed', lines([['成员', person(KIRA.id, KIRA)], ['频道', place(LOBBY)]])]);
	const start = clock;
	for (const [minutes, category, title, color, text, file] of entries.reverse()) {
		clock = start - minutes * 60_000;
		store.record(GUILDS[1].id, { category, title, color: COLORS[color], text, file, names: Object.fromEntries(Object.entries(names).filter(([id]) => text.includes(id))) });
	}
	clock = start;
	return store;
}

function createSample() {
	const store = createStore(':memory:');
	const now = Math.floor(Date.now() / HOUR_MS);
	for (const { id } of STATS) store.turnOn(id);
	for (const { id: guildId } of GUILDS.slice(0, 2)) {
		const messages = [];
		const voice = [];
		for (let back = 0; back < HOURS; back++) {
			const hour = now - back;
			const busy = (hour + 8) % 24 > 18 ? 3 : 1;
			for (let i = 0; i < 4; i++) {
				const who = Math.floor(random(back * 7 + i) ** 2 * PEOPLE.length);
				const where = { guildId, hour, channelId: `c${Math.floor(random(back * 3 + i) ** 2 * CHANNELS.length)}`, userId: `u${who}` };
				messages.push({ ...where, count: 1 + Math.round(random(back + i * 31) * 9 * busy) });
				if (busy > 1) voice.push({ ...where, state: 0, seconds: Math.round(random(back + i * 17) * 3000) });
			}
		}
		store.add({
			messages,
			voice,
			activities: GAMES.map((name, i) => ({ guildId, hour: now, name, seconds: Math.round(200_000 / (i + 1)) })),
			members: [{ guildId, hour: now - HOURS, members: 398, online: 60, idle: 12, dnd: 7 }, { guildId, hour: now, members: 412, online: 71, idle: 15, dnd: 8, joins: 15, leaves: 6 }],
			users: PEOPLE.map((name, i) => ({ guildId, userId: `u${i}`, name, avatarUrl: null })),
			channels: CHANNELS.map((name, i) => ({ guildId, channelId: `c${i}`, name, public: name !== '工作人员' })),
		});
	}

	const discord = {
		authorizeUrl: (state: string) => `/auth/callback?code=sample&state=${state}`,
		exchange: async () => ({ token: 'sample', expiresAt: Date.now() + HOURS * HOUR_MS }),
		user: async () => ({ id: '300000000000000001', name: 'Sample', avatar: null }),
		guilds: async () => GUILDS,
		revoke: async () => new Response(),
	};
	const directory = {
		guild: async (id: string) => ({ ...GUILDS.find((one) => one.id === id)!, members: 412 }),
		access: async (id: string) => GUILDS.find((one) => one.id === id) ?? null,
		channels: async (id: string) => ({ bot: id === GUILDS[1].id ? AUDIT_LOG : 0n, channels: LOG_CHANNELS }),
	};
	return createWebApp({
		discord,
		store,
		secret: 'only for made-up numbers on this computer',
		secure: false,
		distDir: path.join(__dirname, '..', 'web', 'dist'),
		sourceUrl: 'https://github.com/finalseries/finalbot',
		api: createApi({ keys: [], store, directory, dataDir: __dirname }),
		serverLog: createServerLog({ store: sampleLog(), directory, timeZone: store.timeZone }),
	});
}

if (require.main === module) {
	createSample().listen(8790, '127.0.0.1', () => console.log('Sample page: http://localhost:8790'));
}

const api = { createSample, GUILDS };
module.exports = api;
export type Api = typeof api;
