// Shapes shared across the bot. Types only: Node strips this file to nothing at run time.

// JSON that another service sends (admin, TMDB, LinkHub, X, ...). Its shape is not ours to promise, so the
// compiler does not check it; the code that reads it uses ?. and ?? where a field can be missing.
export type Json = any;

export type Platform = 'discord' | 'line';
export type Log = Pick<Console, 'info' | 'warn'>;

// What index.ts hangs on the Discord client for the commands to reach.
declare module 'discord.js' {
	interface Client {
		commands: import('discord.js').Collection<string, BotCommand>;
		autoParseChannels: ReturnType<import('./autoParseChannels.ts').Api['createChannelStore']>;
	}
}

// ─── Link parsing ───

export type MediaStage = 'downloading' | 'compressing' | 'retrying';
export type OnStage = (stage: MediaStage) => unknown;

export interface FetchOptions {
	// 'alt' is the retry rung's different yt-dlp settings (sites/video.ts).
	strategy?: 'default' | 'alt';
	allowLowQualityYouTube?: boolean;
}

export interface MediaFile {
	path: string;
	name: string;
	ext?: string;
	isVideo?: boolean;
	durationSec?: number;
}

export interface VideoInfo {
	id?: string;
	uploader?: string;
	uploaderId?: string;
	channel?: string;
	title?: string;
	description?: string;
}

// What ffprobe read. `unavailable`: there is no ffprobe, which says nothing about the file.
export interface VideoProbe {
	width?: number;
	height?: number;
	codec?: string;
	duration?: number;
	unavailable?: boolean;
}

export interface MediaStats {
	files: { name: string; bytes: number; durationSec: number | null }[];
	bytes: number;
	durationSec: number | null;
}

export interface MediaResult {
	files: MediaFile[];
	// Number of items before the download budget dropped any attachments.
	totalFiles?: number;
	author: string;
	text: string;
	compressed: boolean;
	// Shown under the post.
	note?: string;
	info?: VideoInfo;
	// Added by the fallback chain: what was measured, and which rung delivered it.
	stats?: MediaStats;
	layer?: string;
}

export type SiteFetcher = (
	url: string,
	dir: string,
	maxBytes: number,
	onStage?: OnStage,
	options?: FetchOptions,
) => Promise<MediaResult>;

export interface JobLog {
	info(...args: unknown[]): void;
	warn(...args: unknown[]): void;
}

export interface DownloadedMedia extends MediaResult {
	site: string;
	log: JobLog;
	cleanup(): Promise<void>;
}

// ─── Reports to the admin ───

export interface AdminGroup {
	external_id: string;
	name: string;
	icon_url?: string | null;
	member_count: number;
}

// Who asked for a parse.
export interface LogContext {
	source: 'auto' | 'command';
	group_external_id: string | null;
	user_external_id: string | null;
	user_name?: string | null;
}

export interface ParseEntry extends LogContext {
	platform: Platform;
	url: string;
	site?: string;
	result: 'success' | 'failed' | 'busy';
	error_message?: string;
	duration_ms?: number;
	file_count?: number;
	compressed?: boolean;
}

export interface VoiceSession {
	guild_external_id: string;
	channel_external_id: string;
	channel_name: string;
	user_external_id: string;
	user_name: string | null;
	user_avatar_url: string | null;
	joined_at: string;
	joined_time_estimated: boolean;
	left_at: string;
	duration_seconds: number;
	end_reason: string;
}

export interface Dependency {
	name: string;
	category: string;
	kind: string;
	source: string;
	usage?: string;
	installed_version?: string | null;
	critical?: boolean;
}

// Whose cost an AI call is (aiUsage.ts).
export interface AiCaller {
	platform: Platform | 'system';
	id?: string | null;
	name?: string | null;
	avatarUrl?: string | null;
	trigger?: string;
}

// The endpoint and shared secret of a signed webhook (openbotWebhook.ts).
export interface WebhookConfig {
	url: string;
	secret: string;
}

export interface WebhookOptions {
	fetchImpl?: typeof fetch;
	now?: () => number;
	wait?: (ms: number) => Promise<unknown>;
	timeoutMs?: number;
	attempts?: number;
	retryDelayMs?: number;
}
