import type { OnStage } from '../types.ts';
const { fetchVideo }: import('./video.ts').Api = require('./video.ts');
const { fetchOpenGraph, previewResult }: import('./openGraph.ts').Api = require('./openGraph.ts');

const IMAGE_URL_PATTERN = /^https:\/\/[\w.-]+\.(?:fbcdn\.net|fbsbx\.com)\//i;

// Video posts and reels: yt-dlp gets the video. Its title is engagement stats
// ("51K views · 501 reactions | ..."), so the text comes from description instead.
async function fetchFacebookVideo(url: string, dir: string, maxBytes: number, onStage?: OnStage) {
	const video = await fetchVideo(url, dir, maxBytes, onStage);
	const { uploader, description } = video.info;
	return {
		...video,
		author: uploader ?? '',
		text: description ?? '',
	};
}

// Photo/text posts: the link preview gives the author, text and first image.
async function fetchFacebookPreview(url: string, dir: string, maxBytes: number, onStage?: OnStage) {
	const meta = await fetchOpenGraph(url);
	const author = meta['og:title'] ?? '';
	const text = meta['og:description'] ?? '';
	const imageUrl = meta['og:image'] ?? '';
	// Private posts and login walls come back without post data (or titled "Facebook"/"Log in").
	if ((!text && !imageUrl) || /^(?:facebook|log in|登入|登录)/i.test(author)) {
		throw new Error('Facebook post is private or unavailable without login');
	}

	return previewResult(author, text, imageUrl, IMAGE_URL_PATTERN, dir, maxBytes, onStage);
}

const api = {
	fetchFacebookVideo,
	fetchFacebookPreview,
};
module.exports = api;
export type Api = typeof api;
