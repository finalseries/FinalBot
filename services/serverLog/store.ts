const path: typeof import('node:path') = require('node:path');
const { DATA_DIR }: import('../env.ts').Api = require('../env.ts');
const { escapeMarkdown }: typeof import('discord.js') = require('discord.js');
const { openDatabase }: import('../sqlite.ts').Api = require('../sqlite.ts');

// Which servers log what, and where: data/server-log.db. A channel per category, and the channels that are
// left out. What gets logged is posted to Discord; only a server that asks for it also has it kept here, for
// the web page, and only for so many days. The bot and the web page both read and write this file.

const CATEGORIES = { messages: '讯息', members: '成员', moderation: '管理', voice: '语音', server: '服务器' } as const;
type Category = keyof typeof CATEGORIES;
const ALL_CATEGORIES = Object.keys(CATEGORIES) as Category[];

// Only ever add to the end (sqlite.ts).
const MIGRATIONS = [`
	CREATE TABLE route (
		guild_id TEXT, category TEXT, channel_id TEXT NOT NULL, PRIMARY KEY (guild_id, category)
	) WITHOUT ROWID;
	CREATE TABLE ignored (guild_id TEXT, channel_id TEXT, PRIMARY KEY (guild_id, channel_id)) WITHOUT ROWID;
`, `
	-- The servers the bot is in, and what it may see (readsContent, seesMembers): the web page can't know.
	CREATE TABLE guild (guild_id TEXT PRIMARY KEY) WITHOUT ROWID;
	CREATE TABLE sees (content INTEGER NOT NULL, members INTEGER NOT NULL);
	CREATE TABLE keep (guild_id TEXT PRIMARY KEY, days INTEGER NOT NULL) WITHOUT ROWID;
	-- text is the card's; names is what the ids in it were called, as JSON; file is the text of a bulk deletion.
	CREATE TABLE entry (
		id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, at INTEGER NOT NULL, category TEXT NOT NULL,
		title TEXT NOT NULL, color INTEGER NOT NULL, text TEXT NOT NULL, names TEXT NOT NULL, file TEXT
	);
	CREATE INDEX entry_by_guild ON entry (guild_id, id);
`];
const CHANNEL_TABLES = ['route', 'ignored'];
const GUILD_TABLES = [...CHANNEL_TABLES, 'guild', 'keep', 'entry'];
const KEEP_DAYS = [7, 30, 90];
const DAY_MS = 24 * 60 * 60 * 1000;

interface GuildLog {
	channels: Partial<Record<Category, string>>;
	ignored: string[];
	// 0: nothing is kept.
	keepDays: number;
}

interface Entry {
	id: number;
	at: number;
	category: Category;
	title: string;
	color: number;
	text: string;
	names: Record<string, string>;
	hasFile: boolean;
}

interface Search {
	category?: Category;
	// Anywhere in the entry, the names in it or its file.
	text?: string;
	// Milliseconds; to is the first moment that no longer counts.
	from?: number;
	to?: number;
	// Only entries older than this one.
	before?: number;
	limit: number;
}

function createLogStore(file: string, { now = Date.now }: { now?: () => number } = {}) {
	const { all, one, run, together, close } = openDatabase(file, MIGRATIONS);
	// What is deleted here is somebody's deleted message: overwrite it in the file as well.
	one('PRAGMA secure_delete = ON');

	const keepDays = (guildId: string): number => one('SELECT days FROM keep WHERE guild_id = ?', guildId)?.days ?? 0;
	// Older ones don't count any more, whether or not the bot cleaned up already.
	const oldest = (guildId: string) => now() - keepDays(guildId) * DAY_MS;
	// Everything past its days, or of a server that no longer keeps any.
	const prune = () => run('DELETE FROM entry WHERE NOT EXISTS (SELECT 1 FROM keep WHERE keep.guild_id = entry.guild_id AND entry.at >= ? - keep.days * ?)', now(), DAY_MS);

	const ignored = (guildId: string): string[] => all('SELECT channel_id FROM ignored WHERE guild_id = ?', guildId).map((row) => row.channel_id);

	return {
		guildLog: (guildId: string): GuildLog => ({
			channels: Object.fromEntries(all('SELECT category, channel_id FROM route WHERE guild_id = ?', guildId).map((row) => [row.category, row.channel_id])),
			ignored: ignored(guildId),
			keepDays: keepDays(guildId),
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
			for (const table of CHANNEL_TABLES) run(`DELETE FROM ${table} WHERE guild_id = ? AND channel_id = ?`, guildId, channelId);
		},
		forgetGuild(guildId: string) {
			together(() => {
				for (const table of GUILD_TABLES) run(`DELETE FROM ${table} WHERE guild_id = ?`, guildId);
			});
		},

		// ── What the bot tells the web page ──

		// Whatever a server left meanwhile had kept goes when its days are over.
		setGuilds(guildIds: string[]) {
			together(() => {
				run('DELETE FROM guild');
				for (const id of guildIds) run('INSERT INTO guild VALUES (?)', id);
			});
		},
		addGuild: (guildId: string) => run('INSERT OR IGNORE INTO guild VALUES (?)', guildId),
		guilds: (): string[] => all('SELECT guild_id FROM guild').map((row) => row.guild_id),
		setSees(content: boolean, members: boolean) {
			together(() => {
				run('DELETE FROM sees');
				run('INSERT INTO sees VALUES (?, ?)', Number(content), Number(members));
			});
		},
		// null: the bot has not run yet.
		sees(): { content: boolean; members: boolean } | null {
			const row = one('SELECT content, members FROM sees');
			return row ? { content: Boolean(row.content), members: Boolean(row.members) } : null;
		},

		// ── Entries kept for the web page ──

		keepDays,
		// 0 stops, and deletes what there is.
		setKeepDays(guildId: string, days: number) {
			if (days) run('INSERT OR REPLACE INTO keep VALUES (?, ?)', guildId, days);
			else run('DELETE FROM keep WHERE guild_id = ?', guildId);
			prune();
		},
		prune,
		record(guildId: string, { category, title, color, text, names, file: attached }: Omit<Entry, 'id' | 'at' | 'hasFile'> & { file?: string }) {
			run('INSERT INTO entry (guild_id, at, category, title, color, text, names, file) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
				guildId, now(), category, title, color, text, JSON.stringify(names), attached ?? null);
		},
		// Newest first.
		entries(guildId: string, { category, text, from = 0, to = Number.MAX_SAFE_INTEGER, before = Number.MAX_SAFE_INTEGER, limit }: Search): Entry[] {
			const like = (wanted: string) => `%${wanted.replace(/[\\%_]/g, '\\$&')}%`;
			// Names in a card are escaped, quoted messages are not.
			const [plain, escaped] = [like(text ?? ''), like(escapeMarkdown(text ?? ''))];
			return all(`
				SELECT id, at, category, title, color, text, names, file IS NOT NULL AS has_file FROM entry
				WHERE guild_id = ? AND id < ? AND at >= ? AND at < ? AND (? IS NULL OR category = ?)
					AND (title LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\' OR names LIKE ? ESCAPE '\\' OR file LIKE ? ESCAPE '\\')
				ORDER BY id DESC LIMIT ?`,
			guildId, before, Math.max(from, oldest(guildId)), to, category ?? null, category ?? null, plain, plain, escaped, plain, plain, limit)
				.map(({ has_file: hasFile, names, ...row }) => ({ ...row, names: JSON.parse(names), hasFile: Boolean(hasFile) }) as Entry);
		},
		file: (guildId: string, id: number): string | null => one('SELECT file FROM entry WHERE guild_id = ? AND id = ? AND at >= ?', guildId, id, oldest(guildId))?.file ?? null,
		close,
	};
}

type LogStore = ReturnType<typeof createLogStore>;
let store: LogStore | undefined;
// Opened when first used, so loading the commands touches no files.
const getStore = () => (store ??= createLogStore(path.join(DATA_DIR, 'server-log.db')));

const api = { ALL_CATEGORIES, CATEGORIES, KEEP_DAYS, createLogStore, getStore };
module.exports = api;
export type Api = typeof api;
export type { Category, Entry, LogStore };
