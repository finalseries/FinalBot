const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const { DATA_DIR }: import('../env.ts').Api = require('../env.ts');

// Which servers log what, and where: a channel per category, and the channels that are left out. What gets
// logged is only posted to Discord, never kept here.

const CATEGORIES = { messages: '讯息', members: '成员', moderation: '管理', voice: '语音', server: '服务器' } as const;
type Category = keyof typeof CATEGORIES;
const ALL_CATEGORIES = Object.keys(CATEGORIES) as Category[];

interface GuildLog {
	channels: Partial<Record<Category, string>>;
	ignored: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isGuildLog = (value: unknown): value is GuildLog => isObject(value)
	&& isObject(value.channels) && Object.values(value.channels).every((id) => typeof id === 'string')
	&& Array.isArray(value.ignored) && value.ignored.every((id) => typeof id === 'string');

function createLogStore({ dir = DATA_DIR, log = console }: { dir?: string; log?: Pick<Console, 'warn'> } = {}) {
	const file = path.join(dir, 'server-log.json');
	let guilds = new Map<string, GuildLog>();
	// Saving over a file that could not be read would lose every server's settings.
	let unreadable = false;
	try {
		const data = JSON.parse(fs.readFileSync(file, 'utf8'));
		if (!isObject(data?.guilds) || !Object.values(data.guilds).every(isGuildLog)) throw new TypeError('not a server log file');
		guilds = new Map(Object.entries(data.guilds as Record<string, GuildLog>));
	}
	catch (error) {
		if (error.code !== 'ENOENT') {
			unreadable = true;
			log.warn('[logger] Could not read the server log settings:', error.message);
		}
	}

	// Saves first: a change that could not be written is not made, and whoever asked for it gets the error.
	function change(guildId: string, edit: (guild: GuildLog) => GuildLog | null) {
		if (unreadable) throw new Error(`${file} could not be read; fix or remove it, then restart the bot`);
		const next = new Map(guilds);
		const edited = edit(guilds.get(guildId) ?? { channels: {}, ignored: [] });
		if (edited) next.set(guildId, edited);
		else next.delete(guildId);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(`${file}.tmp`, JSON.stringify({ guilds: Object.fromEntries(next) }));
		fs.renameSync(`${file}.tmp`, file);
		guilds = next;
	}

	return {
		guildLog: (guildId: string): Readonly<GuildLog> => guilds.get(guildId) ?? { channels: {}, ignored: [] },
		channelFor: (guildId: string, category: Category) => guilds.get(guildId)?.channels[category],
		// channelId null turns the categories off.
		setChannel(guildId: string, categories: Category[], channelId: string | null) {
			change(guildId, ({ channels, ignored }) => ({
				channels: { ...channels, ...Object.fromEntries(categories.map((category) => [category, channelId ?? undefined])) },
				ignored,
			}));
		},
		setIgnored(guildId: string, channelId: string, ignore: boolean) {
			change(guildId, ({ channels, ignored }) => {
				const others = ignored.filter((id) => id !== channelId);
				return { channels, ignored: ignore ? [...others, channelId] : others };
			});
		},
		// The channel is gone: nothing can be logged to it, or needs to be left out of it.
		forgetChannel(guildId: string, channelId: string) {
			const guild = guilds.get(guildId);
			if (!guild || (!guild.ignored.includes(channelId) && !Object.values(guild.channels).includes(channelId))) return;
			change(guildId, ({ channels, ignored }) => ({
				channels: Object.fromEntries(Object.entries(channels).filter(([, id]) => id !== channelId)),
				ignored: ignored.filter((id) => id !== channelId),
			}));
		},
		forgetGuild(guildId: string) {
			if (guilds.has(guildId)) change(guildId, () => null);
		},
	};
}

type LogStore = ReturnType<typeof createLogStore>;
let store: LogStore | undefined;
// Opened when first used, so loading the commands touches no files.
const getStore = () => (store ??= createLogStore());

const api = { ALL_CATEGORIES, CATEGORIES, createLogStore, getStore };
module.exports = api;
export type Api = typeof api;
export type { Category, LogStore };
