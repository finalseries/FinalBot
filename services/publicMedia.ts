import type { MediaFile } from './types.ts';
const fs: typeof import('node:fs/promises') = require('node:fs/promises');
const os: typeof import('node:os') = require('node:os');
const path: typeof import('node:path') = require('node:path');
const crypto: typeof import('node:crypto') = require('node:crypto');
const { execFile }: typeof import('node:child_process') = require('node:child_process');
const { promisify }: typeof import('node:util') = require('node:util');
const { createLogger }: import('./logger.ts').Api = require('./logger.ts');

const log = createLogger('media');

const execFileAsync = promisify(execFile);

// LINE can't take uploads: it downloads images/videos from HTTPS URLs we serve.
// Each job gets an unguessable directory under PUBLIC_MEDIA_DIR, removed after MEDIA_TTL_MS.
const PUBLIC_MEDIA_DIR = process.env.LINE_MEDIA_DIR || path.join(os.tmpdir(), 'line-media');
const FFMPEG_PATH = process.env.FFMPEG_PATH || 'ffmpeg';
const MEDIA_TTL_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

const MAX_IMAGE_BYTES = 10_000_000;
const MAX_PREVIEW_BYTES = 1_000_000;

async function createPreview(input: string, previewPath: string) {
	await execFileAsync(
		FFMPEG_PATH,
		['-y', '-i', input, '-frames:v', '1', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease:out_range=full', '-color_range', 'pc', '-q:v', '4', previewPath],
		{ timeout: 30 * 1000 },
	);
}

interface PublishedFile {
	type: 'video' | 'image';
	urlPath: string;
	previewUrlPath: string;
}

// LINE downloads media by URL. Avoid publishing files the reply cannot include.
async function publishFiles(files: MediaFile[], limit: number) {
	const token = crypto.randomBytes(16).toString('base64url');
	const dir = path.join(PUBLIC_MEDIA_DIR, token);
	const published: PublishedFile[] = [];
	for (const file of files) {
		if (published.length >= limit) break;
		const video = /\.mp4$/i.test(file.name);
		if (!video && !/\.(?:jpe?g|png)$/i.test(file.name)) continue;
		const { size } = await fs.stat(file.path);
		if (!size || (!video && size > MAX_IMAGE_BYTES)) continue;
		if (!published.length) await fs.mkdir(dir, { recursive: true });
		let preview = file.name;
		if (video || size > MAX_PREVIEW_BYTES) {
			preview = `preview-${published.length}.jpg`;
			const target = path.join(dir, preview);
			await createPreview(file.path, target);
			const thumb = await fs.stat(target);
			if (!thumb.size || thumb.size > MAX_PREVIEW_BYTES) throw new Error('Invalid LINE preview size');
		}
		await fs.copyFile(file.path, path.join(dir, file.name));
		published.push({ type: video ? 'video' : 'image', urlPath: `${token}/${file.name}`, previewUrlPath: `${token}/${preview}` });
	}
	return published;
}

async function removeExpiredMedia() {
	const entries = await fs.readdir(PUBLIC_MEDIA_DIR, { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const dir = path.join(PUBLIC_MEDIA_DIR, entry.name);
		const { mtimeMs } = await fs.stat(dir);
		if (Date.now() - mtimeMs > MEDIA_TTL_MS) {
			await fs.rm(dir, { recursive: true, force: true });
		}
	}
}

function startMediaCleanup() {
	const run = () =>
		removeExpiredMedia().catch((error) => log.warn('Public media cleanup failed:', error.message));
	run();
	return setInterval(run, CLEANUP_INTERVAL_MS).unref();
}

const api = {
	PUBLIC_MEDIA_DIR,
	publishFiles,
	startMediaCleanup,
};
module.exports = api;
export type Api = typeof api;
