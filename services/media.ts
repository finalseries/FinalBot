import type { DownloadedMedia, FetchOptions, Json, OnStage, SiteFetcher } from './types.ts';
const fs: typeof import('node:fs/promises') = require('node:fs/promises');
const os: typeof import('node:os') = require('node:os');
const path: typeof import('node:path') = require('node:path');
const { fetchVideo, EmptyFileError, youtubeVideoId }: import('./sites/video.ts').Api = require('./sites/video.ts');
const { fetchFacebookVideo, fetchFacebookPreview }: import('./sites/facebook.ts').Api = require('./sites/facebook.ts');
const { fetchInstagramPost }: import('./sites/instagram.ts').Api = require('./sites/instagram.ts');
const { fetchXiaohongshuNote }: import('./sites/xiaohongshu.ts').Api = require('./sites/xiaohongshu.ts');
const { fetchYouTube }: import('./sites/youtube.ts').Api = require('./sites/youtube.ts');
const { fetchThreadsPost }: import('./sites/threads.ts').Api = require('./sites/threads.ts');
const { fetchXPost }: import('./sites/x.ts').Api = require('./sites/x.ts');
const { withFallbackChain }: import('./sites/chain.ts').Api = require('./sites/chain.ts');
const { createJob, jobLogger, runInJob, formatMb }: import('./mediaLog.ts').Api = require('./mediaLog.ts');

// Sites the bot will fetch from, each with its own fetcher. Add a site by adding an entry.
// Only listed sites are accepted so arbitrary URLs (e.g. LAN addresses) are never requested.
// Every fetcher is wrapped with withFallbackChain(): LinkHub (LINKHUB_API_URL) parses first, the
// site's own parser is the fallback, and yt-dlp sites get one more run with different settings
// (`alt`) when a file comes back empty. A fetcher receives (url, dir, maxBytes, onStage) and
// returns { files, author, text, compressed, note? } — note is an optional line shown under the post.
const fetchVideoAlt: SiteFetcher = (url: string, dir: string, maxBytes: number, onStage?: OnStage) =>
	fetchVideo(url, dir, maxBytes, onStage, { strategy: 'alt' });
const fetchYouTubeAlt: SiteFetcher = (url: string, dir: string, maxBytes: number, onStage?: OnStage, options?: FetchOptions) =>
	fetchYouTube(url, dir, maxBytes, onStage, { ...options, strategy: 'alt' });

// A site is recognised by its pattern, or by matches() when a pattern is not enough.
interface Site {
	name: string;
	pattern?: RegExp;
	matches?(url: string): boolean;
	fetch: SiteFetcher;
}

const SUPPORTED_SITES: Site[] = [
	{
		name: 'TikTok',
		pattern:
			/^https?:\/\/(?:(?:(?:www|m)\.)?tiktok\.com\/(?:@[\w.-]+\/video\/\d+|t\/[\w-]+|v\/\d+)|(?:vm|vt)\.tiktok\.com\/[\w-]+)/i,
		fetch: withFallbackChain(fetchVideo, { site: 'TikTok', alt: fetchVideoAlt }),
	},
	{
		name: 'Facebook',
		pattern:
			/^https?:\/\/(?:(?:(?:www|m|web|mbasic)\.)?facebook\.com\/(?:share\/(?:[prv]\/)?[\w-]+|[\w.-]+\/posts\/|groups\/[\w.-]+\/(?:posts|permalink)\/|permalink\.php\?|story\.php\?|photo(?:\.php)?\/?\?|[\w.-]+\/photos\/|reel\/\d+|watch\/?\?|[\w.-]+\/videos\/)|fb\.watch\/[\w-]+)/i,
		// LinkHub's Cobalt returns another reel's video for some Facebook links (it takes the first video
		// in the page), so yt-dlp goes first; LinkHub is the second try and the link preview the last.
		fetch: withFallbackChain(fetchFacebookPreview, { site: 'Facebook', first: fetchFacebookVideo }),
	},
	{
		name: 'Instagram',
		pattern:
			/^https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:reels?|p|tv)\/[\w-]+|^https?:\/\/(?:www\.)?instagram\.com\/share\/(?:reel\/|p\/)?[\w-]+/i,
		fetch: withFallbackChain(fetchInstagramPost, { site: 'Instagram' }),
	},
	{
		name: '小红书',
		pattern:
			/^https?:\/\/(?:xhslink\.com\/(?:[a-z]\/)?\w+|(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/[\da-f]+)/i,
		fetch: withFallbackChain(fetchXiaohongshuNote, { site: '小红书' }),
	},
	{
		name: 'YouTube',
		matches: (url) => Boolean(youtubeVideoId(url)),
		fetch: withFallbackChain(fetchYouTube, { site: 'YouTube', alt: fetchYouTubeAlt }),
	},
	{
		name: 'B站',
		// Videos (BV / av ids) and the b23.tv / bili2233.cn short links the app shares.
		pattern:
			/^https?:\/\/(?:(?:(?:www|m)\.)?bilibili\.com\/video\/(?:BV\w{10}|av\d+)|(?:b23\.tv|bili2233\.cn)\/[\w-]+)/i,
		fetch: withFallbackChain(fetchVideo, { site: 'B站', alt: fetchVideoAlt }),
	},
	{
		name: 'Threads',
		pattern:
			/^https?:\/\/(?:www\.)?threads\.(?:com|net)\/(?:@[\w.]+\/post\/[\w-]+|share\/[\w-]+)/i,
		fetch: withFallbackChain(fetchThreadsPost, { site: 'Threads' }),
	},
	{
		name: 'X',
		// Also the fxtwitter / vxtwitter / fixupx mirrors people share for better embeds.
		pattern:
			/^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:\w{1,15}|i(?:\/web)?)\/status(?:es)?\/\d+/i,
		fetch: withFallbackChain(fetchXPost, { site: 'X' }),
	},
];

const URL_TOKEN_PATTERN = /https?:\/\/[^\s<>]+/gi;

function findSupportedSite(url: string) {
	return SUPPORTED_SITES.find((site) => site.matches?.(url) ?? site.pattern!.test(url)) ?? null;
}

function extractMediaUrls(text: string | null | undefined) {
	const urls = String(text ?? '').match(URL_TOKEN_PATTERN) ?? [];
	return [...new Set(urls.filter((url) => findSupportedSite(url)))];
}

// True when the text is nothing but supported links (an optional <...> wrapper included),
// so deleting the message loses nothing.
function isOnlyMediaUrls(text: string | null | undefined) {
	const tokens = String(text ?? '')
		.split(/\s+/)
		.filter(Boolean)
		.map((token) => token.replace(/^<(.*)>$/, '$1'));
	return tokens.length > 0 && new Set(tokens).size === tokens.length &&
		tokens.every((token) => /^https?:\/\/[^\s<>]+$/i.test(token) && findSupportedSite(token));
}

// Fetches a supported link into a fresh temp dir. Caller must call cleanup() when done, and can
// log later steps (uploading) under the same job with the returned log.
// onStage is called with 'downloading' and (if needed) 'compressing' as the work progresses.
async function downloadMedia(url: string, maxBytes: number, onStage?: OnStage, options?: FetchOptions): Promise<DownloadedMedia> {
	const site = findSupportedSite(url);
	if (!site) {
		throw new Error(`Unsupported URL: ${url}`);
	}

	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'media-'));
	const cleanup = () => fs.rm(dir, { recursive: true, force: true });
	const job = createJob(site.name);
	const log = jobLogger(job);

	try {
		log.info(`start ${url} (upload limit ${formatMb(maxBytes)})`);
		const result = await runInJob(job, () => site.fetch(url, dir, maxBytes, onStage, options));
		const sizes = await Promise.all(
			result.files.map((file) => fs.stat(file.path).then((stat) => stat.size)),
		);
		// Last line of defence for every site: a 0-byte attachment is never a valid result.
		if (sizes.some((size: Json) => size === 0)) {
			throw new EmptyFileError('a downloaded file is 0 bytes');
		}
		log.info(
			`parsed: ${result.files.length} file(s), ${formatMb(sizes.reduce((a: Json, b: Json) => a + b, 0))}` +
				`${result.compressed ? ', compressed' : ''}${result.note ? `, note "${result.note}"` : ''}`,
		);
		return { ...result, site: site.name, log, cleanup };
	}
	catch (error) {
		log.warn(`failed: ${error.message}`);
		await cleanup();
		if (error.code === 'VIDEO_TOO_LONG') {
			// Space out Latin names ("到 TikTok 观看") but not Chinese ones ("到小红书观看").
			const name = /^[\x20-\x7e]+$/.test(site.name) ? ` ${site.name} ` : site.name;
			error.userMessage = `影片太长，压缩后会太糊，建议直接到${name}观看`;
		}
		throw error;
	}
}

const api = {
	SUPPORTED_SITES,
	findSupportedSite,
	extractMediaUrls,
	isOnlyMediaUrls,
	downloadMedia,
};
module.exports = api;
export type Api = typeof api;
