import type { FetchOptions, MediaResult, OnStage } from '../types.ts';
const { fetchVideo }: import('./video.ts').Api = require('./video.ts');

// YouTube via yt-dlp. uploader is the channel's display name and uploader_id its
// @handle (e.g. "YouTube" / "@YouTube"), so build the author from both rather than "@<name>".
async function fetchYouTube(url: string, dir: string, maxBytes: number, onStage?: OnStage, options?: FetchOptions): Promise<MediaResult> {
	const video = await fetchVideo(url, dir, maxBytes, onStage, options);
	const { uploader, uploaderId, title } = video.info;
	const handle = uploaderId?.startsWith('@') && uploaderId.slice(1) !== uploader ? uploaderId : '';
	return {
		...video,
		author: [uploader, handle].filter(Boolean).join(' '),
		text: title || '',
	};
}

const api = {
	fetchYouTube,
};
module.exports = api;
export type Api = typeof api;
