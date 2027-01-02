import type { Json } from './types.ts';
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');
const { DatabaseSync }: typeof import('node:sqlite') = require('node:sqlite');

type Value = string | number | null;

// Opens one of the bot's SQLite files. The bot and the web page (web.ts) are separate processes on the same
// files. migrations are applied in order, each once; the file remembers how many it has had (user_version).
// Only ever add to the end.
function openDatabase(file: string, migrations: string[]) {
	if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
	// Waits for the other process' writes instead of failing.
	const db = new DatabaseSync(file, { timeout: 5000 });
	db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');

	const statements = new Map<string, import('node:sqlite').StatementSync>();
	function prepared(sql: string) {
		let statement = statements.get(sql);
		if (!statement) statements.set(sql, statement = db.prepare(sql));
		return statement;
	}
	const all = (sql: string, ...values: Value[]): Json[] => prepared(sql).all(...values);
	const one = (sql: string, ...values: Value[]): Json => prepared(sql).get(...values);
	const run = (sql: string, ...values: Value[]) => Number(prepared(sql).run(...values).changes);

	// All of it or nothing.
	function together<T>(work: () => T): T {
		db.exec('BEGIN IMMEDIATE');
		try {
			const result = work();
			db.exec('COMMIT');
			return result;
		}
		catch (error) {
			db.exec('ROLLBACK');
			throw error;
		}
	}

	// Read again inside: both processes may be opening a new file.
	const migrate = () => together(() => {
		const { user_version: done } = db.prepare('PRAGMA user_version').get() as Json;
		if (done > migrations.length) throw new Error(`${file} was written by a newer version of the bot.`);
		for (const migration of migrations.slice(done)) db.exec(migration);
		db.exec(`PRAGMA user_version = ${migrations.length}`);
	});
	try {
		migrate();
	}
	catch (error) {
		db.close();
		throw error;
	}

	return { all, one, run, together, close: () => db.close() };
}

const api = { openDatabase };
module.exports = api;
export type Api = typeof api;
export type { Value };
