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

// hasFile: a button opens the file, which is better than saying there is one.
export function rowsOf({ text, hasFile }: LogEntry) {
	const rows: Row[] = [];
	for (const line of text.split('\n')) {
		const [, label, value] = /^\*\*(.+?)\*\*：(.*)$/.exec(line) ?? [];
		const last = rows[rows.length - 1];
		if (label) rows.push({ label, value, quote: null });
		else if (!last) rows.push({ label: '', value: line, quote: null });
		else if (line.startsWith('> ')) last.quote = last.quote === null ? line.slice(2) : `${last.quote}\n${line.slice(2)}`;
		else last.value += `\n${line}`;
	}
	return rows.filter(({ value }) => !(hasFile && value.startsWith('见附件')));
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
			const more = called && called !== name && <span className="opacity-60">（{called}）</span>;
			parts.push(kind === '@'
				? <span key={key}><button type="button" title="只看和这个人有关的" onClick={() => onPerson(id)} className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">{written && '@'}{name}</button>{more}</span>
				: <span key={key}><span className="font-medium">{kind === '#' ? '#' : written && '@'}{name}</span>{more}</span>);
		}
		else if (seconds) {
			const at = Number(seconds) * 1000;
			// Anybody can write a time that no calendar has.
			parts.push(at > MAX_TIME ? all : style === 'R' ? formatAgo(at) : clock.moment(at));
		}
		else if (url) {
			parts.push(<a key={key} href={url} target="_blank" rel="noreferrer" className={written ? 'underline underline-offset-4' : 'text-tint hover:underline'}>在 Discord 打开</a>);
		}
		else {
			parts.push(character);
		}
	}
	return <>{parts}{text.slice(end)}</>;
}

// Without links and buttons, for one line in the list.
export function plainText(text: string, names: LogEntry['names'], moment: (at: number) => string) {
	return text.replace(MARKUP, (all, kind, id, given, seconds, style, url, character) => {
		if (kind) return `${kind === '#' ? '#' : ''}${names[id] ?? (given ? unescape(given) : id)}`;
		if (seconds) return Number(seconds) * 1000 > MAX_TIME ? all : style === 'R' ? formatAgo(Number(seconds) * 1000) : moment(Number(seconds) * 1000);
		return url ? '' : character;
	});
}

// What somebody wrote looks like a message; the version that counts is blue.
export function LogText({ entry, onPerson }: { entry: LogEntry; onPerson: (id: string) => void }) {
	const { names } = entry;
	const rows = rowsOf(entry);
	return (
		<div className="flex flex-col gap-4">
			<dl className="overflow-hidden rounded-[1.125rem] bg-card pl-4 lg:bg-muted/60">
				{rows.filter(({ value }) => value).map(({ label, value }, i) => (
					<div key={i} className="flex gap-4 border-b py-2.5 pr-4 text-[0.9375rem] last:border-0">
						{label && <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>}
						<dd className="min-w-0 flex-1 break-words whitespace-pre-wrap"><Marked text={value} names={names} onPerson={onPerson} /></dd>
					</div>
				))}
			</dl>
			{rows.filter(({ quote }) => quote !== null).map(({ label, quote }) => (
				<figure key={label} className="flex flex-col items-start gap-1">
					<figcaption className="px-3 text-xs text-muted-foreground">{label}</figcaption>
					<blockquote className={cn('max-w-full rounded-[1.125rem] px-3.5 py-2 text-[0.9375rem] break-words whitespace-pre-wrap', label === '改后' ? 'bg-primary text-primary-foreground' : 'bg-card lg:bg-muted')}>
						<Marked written text={quote!} names={names} onPerson={onPerson} />
					</blockquote>
				</figure>
			))}
		</div>
	);
}
