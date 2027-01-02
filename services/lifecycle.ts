import type { Log } from './types.ts';
const { createLogger }: import('./logger.ts').Api = require('./logger.ts');

// How the process stops, for both bots. Anything that must happen before the exit registers a step with
// onShutdown(); a signal (docker stop, a deploy, Ctrl+C) or a crash then runs the phases in this order:
//   stop        no new work, close open records
//   drain       let the running work finish
//   disconnect  leave Discord / close the server
//   flush       send the queued logs, including what the earlier phases logged
const PHASES = ['stop', 'drain', 'disconnect', 'flush'] as const;
type Phase = (typeof PHASES)[number];
type Step = () => unknown;

// Docker kills the container 10 s after SIGTERM.
const SHUTDOWN_LIMIT_MS = 9 * 1000;
const DRAIN_LIMIT_MS = 3 * 1000;

function createLifecycle({
	exit = (code: number) => process.exit(code),
	log = createLogger('process'),
	limitMs = SHUTDOWN_LIMIT_MS,
}: {
	exit?: (code: number) => unknown;
	log?: Log & Pick<Console, 'error'>;
	limitMs?: number;
} = {}) {
	const steps: { phase: Phase; run: Step }[] = [];
	let stopping: Promise<void> | null = null;

	function onShutdown(phase: Phase, run: Step) {
		steps.push({ phase, run });
	}

	async function runPhases() {
		for (const phase of PHASES) {
			await Promise.all(steps.filter((step) => step.phase === phase).map(async ({ run }) => {
				try {
					await run();
				}
				catch (error) {
					log.warn(`Shutdown step (${phase}) failed:`, error);
				}
			}));
		}
	}

	function shutdown(reason: string, code = 0) {
		if (stopping) return stopping;
		log.info(`Shutting down (${reason}).`);
		// A step that hangs must not keep a stopped bot around.
		const timer = setTimeout(() => exit(code), limitMs);
		stopping = runPhases().then(() => {
			clearTimeout(timer);
			exit(code);
		});
		return stopping;
	}

	function installProcessHandlers(target: Pick<NodeJS.Process, 'on'> = process) {
		for (const signal of ['SIGTERM', 'SIGINT'] as const) {
			target.on(signal, () => {
				// A second Ctrl+C: don't wait.
				if (stopping) exit(1);
				else shutdown(signal);
			});
		}
		// One failed request nobody waited for: worth a log line, not worth taking the bot down (Node's default).
		target.on('unhandledRejection', (error: unknown) => log.error('Unhandled rejection:', error));
		// The state after an uncaught exception is unknown: stop, and let Docker start a fresh process.
		target.on('uncaughtException', (error: Error) => {
			log.error('Uncaught exception:', error);
			shutdown('uncaught exception', 1);
		});
	}

	return { onShutdown, shutdown, installProcessHandlers, isShuttingDown: () => stopping !== null };
}

// Resolves to whether the condition came true in time.
async function waitUntil(condition: () => boolean, timeoutMs = DRAIN_LIMIT_MS, stepMs = 100) {
	const end = Date.now() + timeoutMs;
	while (!condition()) {
		if (Date.now() >= end) return false;
		await new Promise((resolve) => setTimeout(resolve, stepMs));
	}
	return true;
}

const api = { ...createLifecycle(), createLifecycle, waitUntil };
module.exports = api;
export type Api = typeof api;
