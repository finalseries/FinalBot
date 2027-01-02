// `npm run web:sample`: the web page with made-up servers and numbers on http://localhost:8790. No Discord,
// no token, nothing kept. "Sign in" goes straight through. Also what scripts/web-smoke.ts looks at.
const path: typeof import('node:path') = require('node:path');
const { createStore }: import('../services/stats/store.ts').Api = require('../services/stats/store.ts');
const { createApi }: import('../services/web/api.ts').Api = require('../services/web/api.ts');
const { createWebApp }: import('../services/web/app.ts').Api = require('../services/web/app.ts');

const HOURS = 90 * 24;
const PEOPLE = ['小鱼', 'Kira', '阿明', 'moonlight', '一个名字特别特别长长长长长长长长长长长长长长长的人', 'Tofu', '老王', 'rin', 'Peko', '橘子', 'zero', '阿花'];
const CHANNELS = ['一般聊天', '游戏', '贴图', '动漫', '工作人员', 'bot-指令'];
const GAMES = ['Minecraft', 'Dota 2', 'VALORANT', 'Stardew Valley', '原神', 'Chess', 'Terraria', 'Factorio'];
const HOUR_MS = 60 * 60 * 1000;
const guild = (digit: number, name: string, seesAll = true) => ({ id: `10000000000000000${digit}`, name, icon: null, seesAll });
const GUILDS = [guild(1, '周末开黑俱乐部', false), guild(2, 'Anime Corner'), guild(3, '刚开启统计的服务器')];

// The same numbers at every start.
function random(seed: number) {
	const x = Math.sin(seed * 99.7) * 43758.5;
	return x - Math.floor(x);
}

function createSample() {
	const store = createStore(':memory:');
	const now = Math.floor(Date.now() / HOUR_MS);
	for (const { id } of GUILDS) store.turnOn(id);
	for (const { id: guildId } of GUILDS.slice(0, 2)) {
		const messages = [];
		const voice = [];
		for (let back = 0; back < HOURS; back++) {
			const hour = now - back;
			const busy = (hour + 8) % 24 > 18 ? 3 : 1;
			for (let i = 0; i < 4; i++) {
				const person = Math.floor(random(back * 7 + i) ** 2 * PEOPLE.length);
				const place = { guildId, hour, channelId: `c${Math.floor(random(back * 3 + i) ** 2 * CHANNELS.length)}`, userId: `u${person}` };
				messages.push({ ...place, count: 1 + Math.round(random(back + i * 31) * 9 * busy) });
				if (busy > 1) voice.push({ ...place, state: 0, seconds: Math.round(random(back + i * 17) * 3000) });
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
	};
	return createWebApp({
		discord,
		store,
		secret: 'only for made-up numbers on this computer',
		secure: false,
		distDir: path.join(__dirname, '..', 'web', 'dist'),
		sourceUrl: 'https://github.com/finalseries/finalbot',
		api: createApi({ keys: [], store, directory, dataDir: __dirname }),
	});
}

if (require.main === module) {
	createSample().listen(8790, '127.0.0.1', () => console.log('Sample page: http://localhost:8790'));
}

const api = { createSample, GUILDS };
module.exports = api;
export type Api = typeof api;
