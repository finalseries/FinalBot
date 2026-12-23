import type { Json } from '../types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');

// Who is signed in lives in the visitor's own cookie, encrypted, so the web page needs no database and
// survives restarts. Nobody can read or change it without the secret (AES-256-GCM).

const IV_BYTES = 12;
const TAG_BYTES = 16;

function createSealer(secret: string, now = Date.now) {
	const key = crypto.createHash('sha256').update(`finalbot-web:${secret}`).digest();

	// purpose keeps one kind of cookie from being accepted as another.
	function seal(purpose: string, data: object, expiresAt: number): string {
		const iv = crypto.randomBytes(IV_BYTES);
		const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
		cipher.setAAD(Buffer.from(purpose));
		const text = Buffer.concat([cipher.update(JSON.stringify({ data, expiresAt }), 'utf8'), cipher.final()]);
		return Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64url');
	}

	// null when missing, changed, sealed with another secret or for another purpose, or expired.
	function open(purpose: string, sealed: string | undefined): Json {
		if (!sealed) return null;
		try {
			const bytes = Buffer.from(sealed, 'base64url');
			const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
			decipher.setAAD(Buffer.from(purpose));
			decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
			const text = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
			const { data, expiresAt } = JSON.parse(text);
			return expiresAt > now() ? data : null;
		}
		catch {
			return null;
		}
	}

	return { seal, open };
}

function readCookie(header: string | undefined, name: string) {
	for (const part of (header ?? '').split(';')) {
		const at = part.indexOf('=');
		if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
	}
	return undefined;
}

// WEB_SESSION_SECRET, or one made up at the first start and kept with the bot's other data.
function sessionSecret(dataDir: string, given = process.env.WEB_SESSION_SECRET): string {
	if (given) {
		if (given.length < 32) throw new Error('WEB_SESSION_SECRET must be 32 characters or longer (or leave it out).');
		return given;
	}
	const file = path.join(dataDir, 'web-session-secret');
	fs.mkdirSync(dataDir, { recursive: true });
	try {
		fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
	}
	catch (error) {
		if (error.code !== 'EEXIST') throw error;
	}
	return fs.readFileSync(file, 'utf8');
}

const api = { createSealer, readCookie, sessionSecret };
module.exports = api;
export type Api = typeof api;
