const path: typeof import('node:path') = require('node:path');
const { DATA_DIR }: import('../env.ts').Api = require('../env.ts');
const { openDatabase }: import('../sqlite.ts').Api = require('../sqlite.ts');

// Which servers log what, and where: data/server-log.db. A channel per category, and the channels that are
// left out. What gets logged is only posted to Discord, never kept here.

const CATEGORIES = { messages: '讯息', members: '成员', moderation: '管理', voice: '语音', server: '服务器' } as const;
type Category = keyof typeof CATEGORIES;
const ALL_CATEGORIES = Object.keys(CATEGORIES) as Category[];

// Only ever add to the end (sqlite.ts).
const MIGRATIONS = [`
	CREATE TABLE route (
		guild_id TEXT, category TEXT, channel_id TEXT NOT NULL, PRIMARY KEY (guild_id, category)
	) WITHOUT ROWID;
	CREATE TABLE ignored (guild_id TEXT, channel_id TEXT, PRIMARY KEY (guild_id, channel_id)) WITHOUT ROWID;
`];
const TABLES = ['route', 'ignored'];

interface GuildLog {
	channels: Partial<Record<Category, string>>;
	ignored: string[];
}

function createLogStore(file: string) {
	const { all, one, run, together, close } = openDatabase(file, MIGRATIONS);

	const ignored = (guildId: string): string[] => all('SELECT channel_id FROM ignored WHERE guild_id = ?', guildId).map((row) => row.channel_id);

	return {
		guildLog: (guildId: string): GuildLog => ({
			channels: Object.fromEntries(all('SELECT category, channel_id FROM route WHERE guild_id = ?', guildId).map((row) => [row.category, row.channel_id])),
			ignored: ignored(guildId),
		}),
		ignored,
		channelFor: (guildId: string, category: Category): string | undefined =>
			one('SELECT channel_id FROM route WHERE guild_id = ? AND category = ?', guildId, category)?.channel_id,
		// channelId null turns the categories off.
		setChannel(guildId: string, categories: Category[], channelId: string | null) {
			together(() => {
				for (const category of categories) {
					if (channelId) run('INSERT OR REPLACE INTO route VALUES (?, ?, ?)', guildId, category, channelId);
					else run('DELETE FROM route WHERE guild_id = ? AND category = ?', guildId, category);
				}
			});
		},
		setIgnored(guildId: string, channelId: string, ignore: boolean) {
			if (ignore) run('INSERT OR IGNORE INTO ignored VALUES (?, ?)', guildId, channelId);
			else run('DELETE FROM ignored WHERE guild_id = ? AND channel_id = ?', guildId, channelId);
		},
		// The channel is gone: nothing can be logged to it, or needs to be left out of it.
		forgetChannel(guildId: string, channelId: string) {
			for (const table of TABLES) run(`DELETE FROM ${table} WHERE guild_id = ? AND channel_id = ?`, guildId, channelId);
		},
		forgetGuild(guildId: string) {
			together(() => {
				for (const table of TABLES) run(`DELETE FROM ${table} WHERE guild_id = ?`, guildId);
			});
		},
		close,
	};
}

type LogStore = ReturnType<typeof createLogStore>;
let store: LogStore | undefined;
// Opened when first used, so loading the commands touches no files.
const getStore = () => (store ??= createLogStore(path.join(DATA_DIR, 'server-log.db')));

const api = { ALL_CATEGORIES, CATEGORIES, createLogStore, getStore };
module.exports = api;
export type Api = typeof api;
export type { Category, LogStore };
