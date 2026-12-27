import type { MediaFile, MediaResult, OnStage } from '../types.ts';
const { fitVideoToLimit, probeVideo, assertUsableVideo, EmptyFileError, MIN_VIDEO_BYTES }: import('./video.ts').Api = require('./video.ts');
type WebStream = import('node:stream/web').ReadableStream;
const fs: typeof import('node:fs') = require('node:fs');
const { Readable }: typeof import('node:stream') = require('node:stream');
const { pipeline }: typeof import('node:stream/promises') = require('node:stream/promises');
const { mediaLog, formatMb }: import('../mediaLog.ts').Api = require('../mediaLog.ts');

const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 1000;
const MAX_DOWNLOAD_BYTES = 500 * 1000 * 1000;
const IMAGE_EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

// Streams url into filePath. allowedUrlPattern pins the host (the site's own CDN) so a site's
// data can never make the bot fetch arbitrary URLs. Returns the response content type.
async function downloadToFile(url: string, filePath: string, allowedUrlPattern: RegExp) {
	if (!allowedUrlPattern.test(url)) {
		throw new Error(`Refusing to download from ${new URL(url).hostname}`);
	}

	const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
	if (!response.ok) {
		throw new Error(`Media request returned HTTP ${response.status}`);
	}
	if (Number(response.headers.get('content-length')) > MAX_DOWNLOAD_BYTES) {
		throw new Error('Media file is too large to download');
	}

	await pipeline(Readable.fromWeb(response.body as WebStream), fs.createWriteStream(filePath));
	mediaLog.info(`downloaded ${formatMb(fs.statSync(filePath).size)} from ${new URL(url).hostname}`);
	return (response.headers.get('content-type') ?? '').split(';')[0].trim();
}

function imageExtension(contentType: string) {
	return IMAGE_EXTENSIONS[contentType] ?? null;
}

// LINE can filter the downloaded files again for its own format and reply limits.
function attachmentNote(media: MediaResult, attached: number) {
	const total = media.totalFiles ?? media.files.length;
	if (attached >= total) return media.note;
	const reason = attached === media.files.length ? '受上传上限' : '';
	return `共 ${total} 个媒体，${reason}只附上 ${attached} 个`;
}

// All sites share the upload budget. Only a lone video can be recompressed to fit.
async function attachFiles(
	result: MediaResult, count: number, dir: string, maxBytes: number, onStage: OnStage | undefined,
	download: (index: number, remaining: number) => Promise<MediaFile | null>,
	{ filePrefix = '', youtube = false, allowLowQualityYouTube = false, checkVideos = false } = {},
) {
	let remaining = maxBytes;
	for (let index = 1; index <= count && remaining > 0; index++) {
		const file = await download(index, remaining);
		if (!file) continue;
		if (count === 1 && file.isVideo) {
			const { filePath, compressed } = await fitVideoToLimit(file.path, dir, maxBytes, onStage, file.durationSec, { youtube, allowLowQualityYouTube });
			result.files.push({ path: filePath, name: `${filePrefix}video.${compressed ? 'mp4' : file.ext ?? 'mp4'}` });
			result.compressed = compressed;
			return result;
		}
		const { size } = await fs.promises.stat(file.path);
		if (!size) throw new EmptyFileError(`item ${index} is 0 bytes`);
		if (checkVideos && file.isVideo) {
			const probe = size >= MIN_VIDEO_BYTES ? await probeVideo(file.path) : null;
			assertUsableVideo(size, probe, `item ${index}`);
		}
		if (size > remaining) {
			mediaLog.info(`skipping item ${index} (${formatMb(size)}): over the upload limit`);
			continue;
		}
		remaining -= size;
		result.files.push({ ...file, name: filePrefix + file.name });
	}
	if (!result.files.length) throw new Error('No media items fit the upload limit');
	if (result.files.length < count) {
		result.totalFiles = count;
		result.note = attachmentNote(result, result.files.length);
	}
	return result;
}

const api = {
	attachFiles,
	attachmentNote,
	downloadToFile,
	imageExtension,
};
module.exports = api;
export type Api = typeof api;
