import { useSyncExternalStore } from 'react';

export type Theme = 'system' | 'light' | 'dark';

const KEY = 'theme';
const system = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function stored(): Theme {
	try {
		const value = localStorage.getItem(KEY);
		return value === 'light' || value === 'dark' ? value : 'system';
	}
	catch {
		// Storage is blocked: follow the system.
		return 'system';
	}
}

let theme = stored();

function apply() {
	document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && system.matches));
}

export function startTheme() {
	apply();
	system.addEventListener('change', apply);
}

export function setTheme(next: Theme) {
	theme = next;
	try {
		localStorage.setItem(KEY, next);
	}
	catch {
		// Then it lasts until the page is closed.
	}
	apply();
	for (const listener of listeners) listener();
}

export const useTheme = () => useSyncExternalStore((listener) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
}, () => theme);
