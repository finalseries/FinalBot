import type { OnStage } from '../types.ts';
const { imageExtension }: import('./download.ts').Api = require('./download.ts');
const { EmptyFileError }: import('./video.ts').Api = require('./video.ts');
const { mediaLog }: import('../mediaLog.ts').Api = require('../mediaLog.ts');
const fs: typeof import('node:fs/promises') = require('node:fs/promises');
const path: typeof import('node:path') = require('node:path');
const { pipeline }: typeof import('node:stream/promises') = require('node:stream/promises');

// Facebook and Instagram serve link-preview (Open Graph) data to known crawlers without a login.
// That gives the author, post text and cover image, but never the video file itself.
const CRAWLER_USER_AGENT = 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)';
const REQUEST_TIMEOUT_MS = 15 * 1000;

// Shown under posts built from link-preview data, so readers know it is not the full post.
const PREVIEW_NOTE = '无法取得完整内容，只显示预览';

function decodeHtmlEntities(text: string) {
	return text
		.replace(/&#x([0-9a-f]+);/gi, (_: string, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_: string, dec: string) => String.fromCodePoint(Number(dec)))
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, '\'')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}

function parseOpenGraph(html: string) {
	const meta: Record<string, string> = {};
	for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
		const key = tag.match(/\b(?:property|name)="([^"]+)"/i)?.[1];
		const content = tag.match(/\bcontent="([^"]*)"/i)?.[1];
		if (key && content !== undefined && !(key in meta)) {
			meta[key] = decodeHtmlEntities(content);
		}
	}
	return meta;
}

async function fetchOpenGraph(url: string) {
	const response = await fetch(url, {
		headers: { 'User-Agent': CRAWLER_USER_AGENT },
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`${new URL(url).hostname} returned HTTP ${response.status}`);
	}
	const meta = parseOpenGraph(await response.text());
	// Reproduction logs must not carry the page title itself.
	mediaLog.info(`link preview: title ${(meta['og:title'] ?? '').length} chars, image ${meta['og:image'] ? 'yes' : 'no'}`);
	return meta;
}

// Fetch decodes the body, but Content-Length still describes the encoded bytes.
function declaredImageExceedsLimit(headers: Headers, maxBytes: number) {
	const encoding = headers.get('content-encoding')?.toLowerCase();
	if ((encoding && encoding !== 'identity') || headers.has('transfer-encoding')) return false;
	const length = headers.get('content-length') ?? '';
	if (!/^\d+$/.test(length)) return false;
	const bytes = Number(length);
	return Number.isSafeInteger(bytes) && bytes > maxBytes;
}

// Exiting the loop early cancels the stream, even if the length was missing or wrong.
async function* imageChunks(body: ReadableStream<Uint8Array>, name: string, maxBytes: number) {
	let size = 0;
	for await (const chunk of body) {
		size += chunk.byteLength;
		if (size > maxBytes) throw new Error('Image exceeds the upload limit');
		yield chunk;
	}
	if (!size) throw new EmptyFileError(`${name} is 0 bytes`);
}

// Downloads og:image into dir, but only from hosts matching allowedUrlPattern (the site's own CDN),
// so a page can't make the bot fetch arbitrary URLs.
async function downloadImage(imageUrl: string, allowedUrlPattern: RegExp, dir: string, maxBytes: number) {
	if (!allowedUrlPattern.test(imageUrl)) {
		return null;
	}

	const response = await fetch(imageUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
	const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim();
	const extension = imageExtension(contentType);
	if (!response.ok || !extension) {
		await response.body?.cancel().catch(() => undefined);
		throw new Error(`Image request returned HTTP ${response.status} (${contentType || 'no type'})`);
	}

	const name = `image.${extension}`;
	const filePath = path.join(dir, name);
	if (!response.body) throw new EmptyFileError(`${name} is 0 bytes`);
	if (declaredImageExceedsLimit(response.headers, maxBytes)) {
		await response.body.cancel().catch(() => undefined);
		throw new Error('Image exceeds the upload limit');
	}

	const body = response.body;
	const file = await fs.open(filePath, 'wx').catch(async (error) => {
		await body.cancel().catch(() => undefined);
		throw error;
	});
	try {
		// Batch small chunks without buffering the entire image.
		const output = file.createWriteStream({ highWaterMark: 1024 * 1024 });
		await pipeline(imageChunks(body, name, maxBytes), output);
	}
	catch (error) {
		await file.close();
		await fs.rm(filePath, { force: true });
		throw error;
	}
	return { path: filePath, name };
}

async function previewResult(author: string, text: string, imageUrl: string, allowed: RegExp, dir: string, maxBytes: number, onStage?: OnStage) {
	onStage?.('downloading');
	const image = await downloadImage(imageUrl, allowed, dir, maxBytes);
	return { files: image ? [image] : [], author, text, note: PREVIEW_NOTE, compressed: false };
}

const api = { fetchOpenGraph, previewResult };
module.exports = api;
export type Api = typeof api;
