import type { JobLog } from './types.ts';
const crypto: typeof import('node:crypto') = require('node:crypto');
const { AsyncLocalStorage }: typeof import('node:async_hooks') = require('node:async_hooks');

// Step-by-step logs for link parsing. Each link gets a job with a short id, and every line is
// prefixed with the site, the id and the time since the job started:
//   [TikTok#3fa2 +4.1s] downloaded 1080x1920 h264, 23.4 MB
// so concurrent downloads stay apart and the slow or failing step is easy to spot.
// The job is carried by AsyncLocalStorage, so site fetchers just call mediaLog.info().
// One link being parsed.
interface Job {
	site: string;
	id: string;
	startedAt: number;
}

const storage = new AsyncLocalStorage<Job>();

function formatMb(bytes: number) {
	if (bytes < 1000 * 1000) return `${Math.round(bytes / 1000)} KB`;
	return `${(bytes / 1000 / 1000).toFixed(1)} MB`;
}

function createJob(siteName: string): Job {
	return { site: siteName, id: crypto.randomBytes(2).toString('hex'), startedAt: Date.now() };
}

function prefix(job?: Job) {
	if (!job) return '[media]';
	return `[${job.site}#${job.id} +${((Date.now() - job.startedAt) / 1000).toFixed(1)}s]`;
}

// A logger fixed to one job, for steps that run outside runInJob (e.g. uploading the result).
function jobLogger(job: Job): JobLog {
	return {
		info: (...args: unknown[]) => console.log(prefix(job), ...args),
		warn: (...args: unknown[]) => console.warn(prefix(job), ...args),
	};
}

function runInJob<T>(job: Job, fn: () => T): T {
	return storage.run(job, fn);
}

// Logs to whichever job the current call belongs to.
const mediaLog: JobLog = {
	info: (...args: unknown[]) => console.log(prefix(storage.getStore()), ...args),
	warn: (...args: unknown[]) => console.warn(prefix(storage.getStore()), ...args),
};

const api = {
	mediaLog,
	createJob,
	jobLogger,
	runInJob,
	formatMb,
};
module.exports = api;
export type Api = typeof api;
