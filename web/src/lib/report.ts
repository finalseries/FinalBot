// Tells the server about errors in the page, so they end up in its log (services/web/app.ts).

const MAX_REPORTS = 5;
let sent = 0;
let reloading = false;

export function reportError(error: unknown) {
	if (reloading || sent++ >= MAX_REPORTS) return;
	const { message, stack } = error instanceof Error ? error : new Error(String(error));
	fetch('/api/client-errors', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-FinalBot': '1' },
		body: JSON.stringify({ message: message.slice(0, 300), stack: stack?.slice(0, 1500), page: window.location.pathname }),
		keepalive: true,
	}).catch(() => undefined);
}

const RELOADED = 'reloaded-at';

export function startReporting() {
	window.addEventListener('error', ({ error, message }) => reportError(error ?? message));
	window.addEventListener('unhandledrejection', ({ reason }) => reportError(reason));
	// After an update the files an open page still wants are gone: load the new page, but never in a loop.
	window.addEventListener('vite:preloadError', () => {
		try {
			if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 60 * 1000) return;
			sessionStorage.setItem(RELOADED, String(Date.now()));
		}
		catch {
			// Storage is blocked, so a loop couldn't be noticed: leave it to the error page.
			return;
		}
		// Let the import reject. Suppressing it gives React.lazy an undefined module before navigation.
		reloading = true;
		window.location.reload();
	});
}
