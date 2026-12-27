import type { Json } from '../types.ts';
const { HOUR_MS, hourOf }: import('./time.ts').Api = require('./time.ts');

// Adds up what happens in the servers, per hour, until it is stored (store.ts) once a minute. Knows
// nothing about Discord: tracker.ts tells it what happened. Counts only, never what was written.

// What somebody in a voice channel is doing, as bits. The seconds of each combination are stored, so which
// of them count can be changed later.
const VOICE = { muted: 1, deafened: 2, alone: 4, afk: 8 } as const;

// Anonymous counts stay in server totals under this id.
const PRIVATE_USER = '0';

// Longer than this without a tick, the computer was asleep: nobody knows who was there.
const MAX_GAP_MS = 5 * 60 * 1000;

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

interface Batch {
	messages: { guildId: string; hour: number; channelId: string; userId: string; count: number }[];
	voice: { guildId: string; hour: number; channelId: string; userId: string; state: number; seconds: number }[];
	activities: { guildId: string; hour: number; name: string; seconds: number }[];
	members: ({ guildId: string; hour: number } & MemberReading)[];
	users: { guildId: string; userId: string; name: string; avatarUrl: string | null }[];
	channels: { guildId: string; channelId: string; name: string; public: boolean }[];
}

type Kind = keyof Batch;
const KINDS: Kind[] = ['messages', 'voice', 'activities', 'members', 'users', 'channels'];

function createCollector({ save, now = Date.now }: { save: (batch: Batch) => void; now?: () => number }) {
	const rows = Object.fromEntries(KINDS.map((kind) => [kind, new Map<string, Json>()])) as Record<Kind, Map<string, Json>>;
	const voice = new Map<string, { at: number; present: VoicePresence[]; privateUntil?: Map<string, number> }>();

	function row(kind: Kind, key: Record<string, string | number>): Json {
		const id = JSON.stringify(Object.values(key));
		let found = rows[kind].get(id);
		if (!found) rows[kind].set(id, found = { ...key });
		return found;
	}

	function add(kind: Kind, key: Record<string, string | number>, field: string, amount: number) {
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
			for (const { userId, channelId, state } of last.present) {
				const privateUntil = last.privateUntil?.get(userId) ?? last.at;
				for (let from = last.at; from < at;) {
					const hidden = from < privateUntil;
					const until = Math.min(at, (hourOf(from) + 1) * HOUR_MS, hidden ? privateUntil : Infinity);
					add('voice', { guildId, hour: hourOf(from), channelId, userId: hidden ? PRIVATE_USER : userId, state }, 'ms', until - from);
					from = until;
				}
			}
		}
		if (present.length) voice.set(guildId, { at, present });
		else voice.delete(guildId);
	}

	function activity(guildId: string, game: string, seconds: number) {
		add('activities', { guildId, hour: hourOf(now()), name: game }, 'seconds', seconds);
	}

	function members(guildId: string, { joins, leaves, ...sizes }: MemberReading) {
		const target = row('members', { guildId, hour: hourOf(now()) });
		Object.assign(target, sizes);
		if (joins) target.joins = (target.joins ?? 0) + joins;
		if (leaves) target.leaves = (target.leaves ?? 0) + leaves;
	}

	const user = (guildId: string, userId: string, name: string, avatarUrl: string | null) =>
		Object.assign(row('users', { guildId, userId }), { name, avatarUrl });
	const channel = (guildId: string, channelId: string, name: string, isPublic: boolean) =>
		Object.assign(row('channels', { guildId, channelId }), { name, public: isPublic });

	// A server switched off: nothing more about it.
	function forget(guildId: string) {
		voice.delete(guildId);
		for (const kind of KINDS) {
			for (const [id, value] of rows[kind]) if (value.guildId === guildId) rows[kind].delete(id);
		}
	}

	// If storing fails everything stays here and keeps adding up until the next time.
	function flush() {
		if (KINDS.every((kind) => !rows[kind].size)) return;
		const batch = Object.fromEntries(KINDS.map((kind) => [kind, [...rows[kind].values()]])) as unknown as Batch;
		batch.voice = [...rows.voice.values()].map(({ ms, ...key }) => ({ ...key, seconds: Math.round(ms / 1000) })).filter(({ seconds }) => seconds > 0);
		save(batch);
		for (const kind of KINDS) rows[kind].clear();
	}

	// Flush known counts while still private. Only a real voice reading can confirm the gap was short enough.
	function flushBeforePublic(userId: string) {
		flush();
		const at = now();
		for (const last of voice.values()) {
			if (!last.present.some((person) => person.userId === userId)) continue;
			last.privateUntil ??= new Map();
			last.privateUntil.set(userId, at);
		}
	}

	return { flushBeforePublic, message, voiceNow, activity, members, user, channel, forget, flush };
}

const api = { createCollector, VOICE, PRIVATE_USER };
module.exports = api;
export type Api = typeof api;
export type { Batch, VoicePresence };
