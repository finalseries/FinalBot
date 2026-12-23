import type { Json } from '../types.ts';
const { randomUUID }: typeof import('node:crypto') = require('node:crypto');

// Adds up what happens in the servers, per hour, and hands it to the admin in batches. Knows nothing
// about Discord: tracker.ts tells it what happened. Counts only, never what was written.

// What somebody in a voice channel is doing, as bits. The admin stores the seconds of each combination
// (module_bot/guild_stats/model.py), so which of them count can be changed later.
const VOICE = { muted: 1, deafened: 2, alone: 4, afk: 8 } as const;

// The admin takes at most this many rows of each kind at once.
const MAX_ROWS = 1000;
// Longer than this without a tick, the computer was asleep: nobody knows who was there.
const MAX_GAP_MS = 5 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

interface VoicePresence {
	userId: string;
	channelId: string;
	state: number;
}

interface MemberReading {
	members?: number;
	online?: number;
	idle?: number;
	dnd?: number;
	joins?: number;
	leaves?: number;
}

type Row = Record<string, Json>;
type Kind = 'messages' | 'voice' | 'activities' | 'members' | 'users' | 'channels';
type Batch = { batchId: string } & Partial<Record<Kind, Row[]>>;

function createCollector({ send, now = Date.now, log = console }: {
	send: (batch: Batch) => Promise<unknown>;
	now?: () => number;
	log?: Pick<Console, 'warn'>;
}) {
	const kinds: Kind[] = ['messages', 'voice', 'activities', 'members', 'users', 'channels'];
	const rows = Object.fromEntries(kinds.map((kind) => [kind, new Map<string, Row>()])) as Record<Kind, Map<string, Row>>;
	const voice = new Map<string, { at: number; present: VoicePresence[] }>();
	// The name last sent for each person and channel, to send only changes.
	const sentNames = new Map<string, string>();
	let pending: Batch[] = [];
	let flushing: Promise<void> | null = null;

	const hourOf = (at: number) => new Date(Math.floor(at / HOUR_MS) * HOUR_MS).toISOString();

	function row(kind: Kind, key: Row): Row {
		const id = JSON.stringify(Object.values(key));
		let found = rows[kind].get(id);
		if (!found) rows[kind].set(id, found = { ...key });
		return found;
	}

	function add(kind: Kind, key: Row, field: string, amount: number) {
		const target = row(kind, key);
		target[field] = (target[field] ?? 0) + amount;
	}

	function message(guildId: string, channelId: string, userId: string) {
		add('messages', { guildId, hour: hourOf(now()), channelId, userId }, 'count', 1);
	}

	// Who is in voice in this server from now on. The time since the last call goes to who was there until now.
	function voiceNow(guildId: string, present: VoicePresence[]) {
		const at = now();
		const last = voice.get(guildId);
		if (last && at - last.at <= MAX_GAP_MS) {
			for (let from = last.at; from < at;) {
				const until = Math.min(at, (Math.floor(from / HOUR_MS) + 1) * HOUR_MS);
				for (const { userId, channelId, state } of last.present) {
					add('voice', { guildId, hour: hourOf(from), channelId, userId, state }, 'ms', until - from);
				}
				from = until;
			}
		}
		if (present.length) voice.set(guildId, { at, present });
		else voice.delete(guildId);
	}

	function activity(guildId: string, game: string, seconds: number) {
		add('activities', { guildId, hour: hourOf(now()), name: game.slice(0, 128) }, 'seconds', seconds);
	}

	function members(guildId: string, reading: MemberReading) {
		const target = row('members', { guildId, hour: hourOf(now()) });
		const { joins, leaves, ...sizes } = reading;
		Object.assign(target, sizes);
		if (joins) target.joins = (target.joins ?? 0) + joins;
		if (leaves) target.leaves = (target.leaves ?? 0) + leaves;
	}

	function name(kind: 'users' | 'channels', key: Row, value: Row) {
		const id = JSON.stringify(Object.values(key));
		const text = JSON.stringify(value);
		if (sentNames.get(id) === text) return;
		sentNames.set(id, text);
		rows[kind].set(id, { ...key, ...value });
	}

	// Avatar URLs are well under the 512 limit; drop one that somehow isn't rather than lose the batch.
	const user = (guildId: string, userId: string, displayName: string, avatarUrl: string | null) =>
		name('users', { guildId, userId }, { name: displayName.slice(0, 128), avatarUrl: avatarUrl && avatarUrl.length <= 512 ? avatarUrl : null });
	const channel = (guildId: string, channelId: string, channelName: string, isPublic: boolean) =>
		name('channels', { guildId, channelId }, { name: channelName.slice(0, 100), public: isPublic });

	// A server switched off: nothing more about it, and its names are sent again if it returns.
	function forget(guildId: string) {
		voice.delete(guildId);
		for (const kind of kinds) {
			for (const [id, value] of rows[kind]) if (value.guildId === guildId) rows[kind].delete(id);
		}
		for (const id of sentNames.keys()) if (id.startsWith(`["${guildId}"`)) sentNames.delete(id);
	}

	function takeRows(kind: Kind): Row[] {
		const taken = [...rows[kind].values()];
		rows[kind].clear();
		if (kind !== 'voice') return taken;
		return taken
			.map(({ ms, ...rest }) => ({ ...rest, seconds: Math.round(ms / 1000) }))
			.filter(({ seconds }) => seconds > 0);
	}

	function cutBatches(): Batch[] {
		const batches: Batch[] = [];
		for (const kind of kinds) {
			const taken = takeRows(kind);
			for (let i = 0; i * MAX_ROWS < taken.length; i++) {
				batches[i] ??= { batchId: randomUUID() };
				batches[i][kind] = taken.slice(i * MAX_ROWS, (i + 1) * MAX_ROWS);
			}
		}
		return batches;
	}

	async function sendPending() {
		// While the admin is away everything keeps adding up in the rows above, so memory stays small.
		if (!pending.length) pending = cutBatches();
		while (pending.length) {
			try {
				// The same id each time: one that arrived although its answer got lost isn't added twice.
				await send(pending[0]);
			}
			catch (error) {
				const refused = error.status >= 400 && error.status < 500;
				log.warn(`[stats] Report ${refused ? 'refused' : 'failed, trying again later'}:`, error.message);
				if (!refused) return;
			}
			pending.shift();
		}
	}

	function flush() {
		flushing ??= sendPending().finally(() => {
			flushing = null;
		});
		return flushing;
	}

	return { message, voiceNow, activity, members, user, channel, forget, flush };
}

const api = { createCollector, VOICE };
module.exports = api;
export type Api = typeof api;
export type { VoicePresence };
