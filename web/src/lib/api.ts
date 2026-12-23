import { keepPreviousData, QueryClient, useQuery } from '@tanstack/react-query';

// What web.ts answers (services/web/app.ts).

export interface Guild {
	id: string;
	name: string;
	icon: string | null;
}

export interface Me {
	user: { id: string; name: string; avatar: string | null } | null;
	loginReady: boolean;
	guilds: Guild[];
	// 台北时间, 英国时间…: what days and hours are counted in.
	timezone: string;
	// Where to find the code this server runs (AGPL-3.0, section 13).
	sourceUrl: string;
}

export interface Overview {
	days: number;
	since: string;
	messages: number;
	voiceSeconds: number;
	activeUsers: number;
	previous: { messages: number; voiceSeconds: number };
	daily: { date: string; messages: number; voiceSeconds: number }[];
	members: { count: number | null; change: number | null; onlineAverage: number | null; onlinePeak: number | null; joins: number | null; leaves: number | null };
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

class ApiError extends Error {
	status: number;

	constructor(status: number) {
		super(`HTTP ${status}`);
		this.status = status;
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

async function read<T>(url: string): Promise<T> {
	const response = await fetch(url);
	if (!response.ok) throw new ApiError(response.status);
	return response.json();
}

async function readGuild<T>(url: string): Promise<T> {
	try {
		return await read<T>(url);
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
		if (error instanceof ApiError && error.status === 401) return { user: null, loginReady: true, guilds: [], timezone: '', sourceUrl: '' };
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

export async function signOut() {
	await fetch('/auth/logout', { method: 'POST' });
	queryClient.clear();
	window.location.assign('/');
}
