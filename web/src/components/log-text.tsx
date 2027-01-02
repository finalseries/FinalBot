import type { ReactNode } from 'react';
import { cn } from 'cn';
import type { LogEntry } from '@/lib/api';
import { formatAgo, useClock } from '@/lib/time-zone';

// Shows the text of a log card, which is written for Discord (services/serverLog/text.ts): lines of
// "**label**：value", what somebody wrote as "> " lines below their label, and mentions as <@id>（name）.

interface Row {
	label: string;
	value: string;
	quote: string | null;
}

function rowsOf(text: string) {
	const rows: Row[] = [];
	for (const line of text.split('\n')) {
		const [, label, value] = /^\*\*(.+?)\*\*：(.*)$/.exec(line) ?? [];
		const last = rows[rows.length - 1];
		if (label) rows.push({ label, value, quote: null });
		else if (!last) rows.push({ label: '', value: line, quote: null });
		else if (line.startsWith('> ')) last.quote = last.quote === null ? line.slice(2) : `${last.quote}\n${line.slice(2)}`;
		else last.value += `\n${line}`;
	}
	return rows;
}

const MARKUP = /<(@&|@|#)(\d+)>(?:（((?:\\.|[^）\\])*)）)?|<t:(\d+):(\w)>|(https:\/\/discord\.com\/channels\/[\d/]+)|\\([^A-Za-z0-9\s])/g;
// The last moment a Date can hold.
const MAX_TIME = 8.64e15;
const unescape = (text: string) => text.replace(/\\([^A-Za-z0-9\s])/g, '$1');

// written: as somebody typed it, where a backslash is just a backslash.
function Marked({ text, names, onPerson, written = false }: { text: string; names: LogEntry['names']; onPerson: (id: string) => void; written?: boolean }) {
	const clock = useClock();
	const parts: ReactNode[] = [];
	let end = 0;
	for (const match of text.matchAll(MARKUP)) {
		const [all, kind, id, given, seconds, style, url, character] = match;
		if (written && character) continue;
		parts.push(text.slice(end, match.index));
		end = match.index + all.length;
		const key = match.index;
		if (kind) {
			const called = given === undefined ? undefined : unescape(given);
			const name = names[id] ?? called ?? id;
			const more = called && called !== name && <span className="text-muted-foreground">（{called}）</span>;
			parts.push(kind === '@'
				? <span key={key}><button type="button" title="只看和这个人有关的" onClick={() => onPerson(id)} className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">@{name}</button>{more}</span>
				: <span key={key}><span className="font-medium">{kind === '#' ? '#' : '@'}{name}</span>{more}</span>);
		}
		else if (seconds) {
			const at = Number(seconds) * 1000;
			// Anybody can write a time that no calendar has.
			parts.push(at > MAX_TIME ? all : style === 'R' ? formatAgo(at) : clock.moment(at));
		}
		else if (url) {
			parts.push(<a key={key} href={url} target="_blank" rel="noreferrer" className="underline underline-offset-4">在 Discord 打开</a>);
		}
		else {
			parts.push(character);
		}
	}
	return <>{parts}{text.slice(end)}</>;
}

export function LogText({ entry: { text, names }, onPerson }: { entry: LogEntry; onPerson: (id: string) => void }) {
	return (
		<dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
			{rowsOf(text).map(({ label, value, quote }, i) => (
				<div key={i} className={cn('flex max-w-full flex-wrap gap-x-2', quote !== null && 'w-full')}>
					{label && <dt className="shrink-0 text-muted-foreground">{label}</dt>}
					{value && <dd className="min-w-0 break-words whitespace-pre-wrap"><Marked text={value} names={names} onPerson={onPerson} /></dd>}
					{quote !== null && <dd className="mt-0.5 w-full min-w-0 rounded-lg bg-muted px-3 py-2 break-words whitespace-pre-wrap"><Marked written text={quote} names={names} onPerson={onPerson} /></dd>}
				</div>
			))}
		</dl>
	);
}
