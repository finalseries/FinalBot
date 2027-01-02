import { keepPreviousData, QueryClient, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';

// What web.ts answers (services/web/app.ts).

export interface Guild {
	id: string;
	name: string;
	icon: string | null;
	// What there is to see: the statistics are turned on; the bot is there, so its log can be.
	stats: boolean;
	log: boolean;
	// The owner or an administrator: may see every channel.
	admin: boolean;
}

export interface Me {
	user: { id: string; name: string; avatar: string | null } | null;
	loginReady: boolean;
	guilds: Guild[];
	// 台北时间, 英国时间…: what days and hours are counted in.
	timezone: string;
	// Where to find the code this server runs (AGPL-3.0, section 13).
	sourceUrl: string;
	// Whether this server answers other programs (/api/v1).
	apiReady: boolean;
	// Asia/Taipei: for the times in the log. null: this server has no log pages.
	timeZone: string | null;
}

export interface Overview {
	days: number;
	since: string;
	messages: number;
	voiceSeconds: number;
	activeUsers: number;
	previous: { messages: number; voiceSeconds: number };
	daily: { date: string; messages: number; voiceSeconds: number }[];
	// null: not measured.
	members: Record<'count' | 'change' | 'onlineAverage' | 'onlinePeak' | 'idleAverage' | 'dndAverage' | 'joins' | 'leaves', number | null>;
}

export interface Heatmap {
	messages: number[][];
	voiceSeconds: number[][];
}

export type TopKind = 'message_users' | 'voice_users' | 'message_channels' | 'voice_channels' | 'activities';

export interface TopRow {
	id: string | null;
	name: string | null;
	avatarUrl?: string | null;
	public?: boolean;
	value: number;
}

export interface ApiKey {
	name: string;
	createdBy: { id: string; name: string | null };
	createdAt: number;
}

export class ApiError extends Error {
	status: number;
	// What the server calls the problem, e.g. nameTaken.
	code: string;

	constructor(status: number, code = '') {
		super(`HTTP ${status} ${code}`);
		this.status = status;
		this.code = code;
	}
}

const ME = ['me'];

export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 60 * 1000,
			// Being refused doesn't change by asking again.
			retry: (failures, error) => failures < 2 && !(error instanceof ApiError && error.status < 500),
		},
	},
});

async function read<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, init);
	if (!response.ok) throw new ApiError(response.status, (await response.json().catch(() => null))?.error);
	return response.json();
}

async function readGuild<T>(url: string, init?: RequestInit): Promise<T> {
	try {
		return await read<T>(url, init);
	}
	catch (error) {
		// Signed out, or no longer allowed here: find out which.
		if (error instanceof ApiError && (error.status === 401 || error.status === 404)) queryClient.invalidateQueries({ queryKey: ME });
		throw error;
	}
}

async function readMe(): Promise<Me> {
	try {
		return await read<Me>('/api/me');
	}
	catch (error) {
		if (error instanceof ApiError && error.status === 401) return { user: null, loginReady: true, guilds: [], timezone: '', sourceUrl: '', apiReady: false, timeZone: null };
		throw error;
	}
}

export const useMe = () => useQuery({ queryKey: ME, queryFn: readMe });

// Changing the range keeps the old numbers in view until the new ones arrive, but never another server's.
function useGuildQuery<T>(guildId: string, name: string, days: number) {
	return useQuery({
		queryKey: ['guild', guildId, name, days],
		queryFn: () => readGuild<T>(`/api/guilds/${guildId}/${name}?days=${days}`),
		placeholderData: (previous, query) => (query?.queryKey[1] === guildId && query.queryKey[2] === name ? keepPreviousData(previous) : undefined),
	});
}

export const useOverview = (guildId: string, days: number) => useGuildQuery<Overview>(guildId, 'overview', days);
export const useHeatmap = (guildId: string, days: number) => useGuildQuery<Heatmap>(guildId, 'heatmap', days);
export const useTop = (guildId: string, kind: TopKind, days: number) => useGuildQuery<TopRow[]>(guildId, `top/${kind}`, days);

const keysOf = (guildId: string) => ['guild', guildId, 'keys'];

export const useApiKeys = (guildId: string) => useQuery({ queryKey: keysOf(guildId), queryFn: () => readGuild<ApiKey[]>(`/api/guilds/${guildId}/keys`) });

// The server only listens to changes with this header (services/web/app.ts).
const change = (method: string, body?: object): RequestInit => ({
	method,
	headers: { 'X-FinalBot': '1', ...(body && { 'Content-Type': 'application/json' }) },
	body: body && JSON.stringify(body),
});

const refreshKeys = (guildId: string) => () => queryClient.invalidateQueries({ queryKey: keysOf(guildId) });

export const useCreateKey = (guildId: string) => useMutation({
	mutationFn: (name: string) => readGuild<{ key: string }>(`/api/guilds/${guildId}/keys`, change('POST', { name })),
	// Kept in memory only as long as the page shows it.
	gcTime: 0,
	onSettled: refreshKeys(guildId),
});

export const useRemoveKey = (guildId: string) => useMutation({
	mutationFn: (name: string) => readGuild(`/api/guilds/${guildId}/keys?name=${encodeURIComponent(name)}`, change('DELETE')),
	onSettled: refreshKeys(guildId),
});

// ── The server log ──

export type LogCategory = 'messages' | 'members' | 'moderation' | 'voice' | 'server';

// name null: gone, or a channel this person can't see.
interface NamedChannel {
	id: string;
	name: string | null;
}

export interface LogChannel {
	id: string;
	name: string;
	kind: 'text' | 'voice' | 'category' | 'forum';
	parent: string | null;
	public: boolean;
	// What the bot may not do there but has to; null: can't hold a log.
	missing: string[] | null;
}

export interface LogSettings {
	categories: { id: LogCategory; name: string; channel: NamedChannel | null }[];
	ignored: NamedChannel[];
	// 0: nothing is kept; -1: forever.
	keepDays: number;
	keepChoices: { days: number; name: string }[];
	keepDefault: number;
	isAdmin: boolean;
	channels: LogChannel[];
	gaps: ('auditLog' | 'content' | 'members')[];
}

export interface LogEntry {
	id: number;
	at: number;
	category: LogCategory;
	title: string;
	color: number;
	// The card in Discord, in Discord's own markup; names: what the ids in it were called.
	text: string;
	names: Record<string, string>;
	hasFile: boolean;
}

interface LogPage {
	keepDays: number;
	entries: LogEntry[];
	// Where the next page starts; null: that was all.
	next: number | null;
}

export type LogSearch = Partial<Record<'category' | 'q' | 'from' | 'to', string>>;
export type LogChange = { categories: LogCategory[]; channelId: string | null } | { ignore: string; on: boolean } | { keepDays: number };

const logOf = (guildId: string) => ['guild', guildId, 'log'];

// Only the owner and administrators get an answer.
export const useLog = (guildId: string, search: LogSearch, enabled: boolean) => useInfiniteQuery({
	enabled,
	queryKey: [...logOf(guildId), 'entries', search],
	queryFn: ({ pageParam }) => readGuild<LogPage>(`/api/guilds/${guildId}/log?${new URLSearchParams({ ...search, ...(pageParam && { before: String(pageParam) }) })}`),
	// Typing on keeps the last answer in view, but never another server's.
	placeholderData: (previous, query) => (query?.queryKey[1] === guildId ? previous : undefined),
	initialPageParam: null as number | null,
	getNextPageParam: ({ next }) => next,
});

export const useLogFile = (guildId: string, entry: number, wanted: boolean) => useQuery({
	queryKey: [...logOf(guildId), 'file', entry],
	queryFn: () => readGuild<{ text: string }>(`/api/guilds/${guildId}/log/${entry}/file`),
	enabled: wanted,
	staleTime: Infinity,
});

export const useLogSettings = (guildId: string) => useQuery({ queryKey: [...logOf(guildId), 'settings'], queryFn: () => readGuild<LogSettings>(`/api/guilds/${guildId}/log/settings`) });

export const useChangeLog = (guildId: string) => useMutation({
	mutationFn: (wanted: LogChange) => readGuild(`/api/guilds/${guildId}/log/settings`, change('PATCH', wanted)),
	// Waits for the new settings, so that a choice doesn't jump back for a moment.
	onSettled: () => queryClient.invalidateQueries({ queryKey: logOf(guildId) }),
});

export async function signOut() {
	await fetch('/auth/logout', { method: 'POST' });
	queryClient.clear();
	window.location.assign('/');
}
