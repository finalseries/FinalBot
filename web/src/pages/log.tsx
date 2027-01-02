import { Archive, FileText, Lock, ScrollText, Search, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { cn } from 'cn';
import { IconTile } from '@/components/group-list';
import { LogText, plainText, rowsOf } from '@/components/log-text';
import { Segmented } from '@/components/segmented';
import { Failed, Notice } from '@/components/states';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Sheet } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { type LogCategory, type LogEntry, type LogSearch, useLog, useLogFile } from '@/lib/api';
import { CATEGORIES, lookOf } from '@/lib/log';
import { useClock } from '@/lib/time-zone';
import { useIsWide } from '@/lib/use-media';
import { useGuild } from '@/pages/server';

const DAY_MS = 24 * 60 * 60 * 1000;
const TYPING_MS = 300;
const PERSON = /^\d{15,25}$/;
// Days, or a word; in the order of the menu.
const TIMES = [['any', '任何时间'], ['1', '今天'], ['7', '最近 7 天'], ['30', '最近 30 天'], ['custom', '自订日期']] as const;
type Time = typeof TIMES[number][0];
type Filters = Partial<Record<'category' | 'q' | 'time' | 'from' | 'to', string>>;

// The filters are in the address, so going back and sharing a link work.
function useFilters() {
	const [params, setParams] = useSearchParams();
	const clock = useClock();
	const get = (name: keyof Filters) => params.get(name) ?? '';
	const time = TIMES.find(([value]) => value === get('time'))?.[0] ?? 'any';
	const search: LogSearch = {};
	if (get('category') in CATEGORIES) search.category = get('category');
	if (get('q')) search.q = get('q');
	if (time === 'custom') {
		if (get('from')) search.from = get('from');
		if (get('to')) search.to = get('to');
	}
	else if (time !== 'any') {
		search.from = clock.date(Date.now() - (Number(time) - 1) * DAY_MS);
	}
	const filter = (change: Filters) => setParams((current) => {
		const next = new URLSearchParams(current);
		for (const [name, value] of Object.entries(change)) {
			if (value) next.set(name, value);
			else next.delete(name);
		}
		return next;
	}, { replace: true });
	return { search, time, filter };
}

// Searches while typing. A person, chosen by pressing their name, is a token instead of an id.
function SearchField({ q, nameOf, onSearch }: { q: string; nameOf: (id: string) => string; onSearch: (q: string) => void }) {
	const [text, setText] = useState(q);
	const sent = useRef(q);
	useEffect(() => {
		if (text.trim() === q) return undefined;
		const timer = setTimeout(() => {
			sent.current = text.trim();
			onSearch(sent.current);
		}, TYPING_MS);
		return () => clearTimeout(timer);
	// Only what was typed starts a search.
	}, [text]);
	// Searched another way: going back, or clearing all the filters.
	useEffect(() => {
		if (q === sent.current) return;
		sent.current = q;
		setText(q);
	}, [q]);
	const clear = () => {
		setText('');
		onSearch('');
	};
	if (PERSON.test(q)) {
		return (
			<div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[0.625rem] bg-muted pr-1.5 pl-2.5">
				<Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
				<span className="flex h-6 min-w-0 items-center gap-1 rounded-md bg-primary pr-2 pl-1.5 text-[0.8125rem] font-medium text-primary-foreground"><UserRound className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{nameOf(q)}</span></span>
				<Button variant="ghost" size="icon-xs" aria-label="不再只看这个人" onClick={clear} className="ml-auto"><X /></Button>
			</div>
		);
	}
	return (
		<div className="relative min-w-0 flex-1">
			<Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
			<Input value={text} onChange={(event) => setText(event.target.value)} maxLength={100} aria-label="搜索记录" placeholder="搜索成员、频道或内容" autoComplete="off" className="px-8" />
			{text && <Button variant="ghost" size="icon-xs" aria-label="清除搜索" onClick={clear} className="absolute top-1/2 right-1.5 -translate-y-1/2"><X /></Button>}
		</div>
	);
}

function DeletedMessages({ guildId, entry }: { guildId: string; entry: number }) {
	const [open, setOpen] = useState(false);
	const { data, isError, refetch } = useLogFile(guildId, entry, open);
	if (!open) return <Button variant="outline" onClick={() => setOpen(true)} className="self-start"><FileText />看原文</Button>;
	if (isError) return <p role="alert" className="text-sm text-destructive">读不到原文。<button type="button" onClick={() => refetch()} className="text-tint">再试一次</button></p>;
	if (!data) return <Skeleton className="h-24 w-full rounded-[1.125rem]" />;
	return <pre className="overflow-auto lg:max-h-96 rounded-[1.125rem] bg-card px-4 py-3 font-sans text-sm break-words whitespace-pre-wrap lg:bg-muted">{data.text}</pre>;
}

function Detail({ entry, guildId, onPerson }: { entry: LogEntry; guildId: string; onPerson: (id: string) => void }) {
	const { exact } = useClock();
	const { Icon, color } = lookOf(entry);
	return (
		<div className="flex flex-col gap-5">
			<div className="flex items-center gap-3.5">
				<IconTile large color={color}><Icon /></IconTile>
				<div className="min-w-0">
					<h2 className="text-xl font-bold tracking-tight">{entry.title}</h2>
					<p className="text-[0.8125rem] text-muted-foreground">{exact(entry.at)}</p>
				</div>
			</div>
			<LogText entry={entry} onPerson={onPerson} />
			{entry.hasFile && <DeletedMessages guildId={guildId} entry={entry.id} />}
		</div>
	);
}

const WHO = ['作者', '成员', '对象', '频道'];
const BY: Record<string, string> = { 删除者: '删除', 操作者: '操作' };

// Who and where, and below it what somebody wrote, or what changed.
function useSummary(entry: LogEntry) {
	const { names } = entry;
	const { moment } = useClock();
	const rows = rowsOf(entry);
	const plain = (value: string) => plainText(value, names, moment);
	// The username is for the details.
	const short = (value: string) => plain(value.replace(/(<@\d+>)（(?:\\.|[^）\\])*）/g, (all, mention) => (names[mention.slice(2, -1)] ? mention : all)));
	const by = rows.find(({ label }) => label in BY);
	const quoted = rows.findLast(({ quote }) => quote);
	const other = rows.filter(({ label, value }) => label && value && !WHO.includes(label) && !(label in BY) && label !== '发送时间' && label !== '讯息');
	return {
		who: [...rows.filter(({ label, value }) => WHO.includes(label) && value).map(({ value }) => short(value)), by && `由 ${short(by.value)} ${BY[by.label]}`].filter(Boolean).join(' · '),
		what: quoted ? quoted.quote!.replace(/<(@&|@|#)(\d+)>/g, (_all, kind, id) => `${kind === '#' ? '#' : '@'}${names[id] ?? id}`) : other.slice(0, 2).map(({ label, value }) => `${label} ${plain(value)}`).join('，'),
	};
}

function EntryRow({ entry, selected, onSelect }: { entry: LogEntry; selected: boolean; onSelect: () => void }) {
	const { time } = useClock();
	const { who, what } = useSummary(entry);
	const { Icon, color } = lookOf(entry);
	const quiet = selected ? 'text-primary-foreground/80' : 'text-muted-foreground';
	return (
		<li className="group/row">
			<button type="button" aria-current={selected || undefined} onClick={onSelect} className={cn('flex w-full cursor-default gap-3 pl-3.5 text-left outline-none focus-visible:bg-muted active:bg-muted', selected ? 'bg-primary! text-primary-foreground' : 'hover:bg-muted/60')}>
				<span className="pt-3"><IconTile color={color}><Icon /></IconTile></span>
				<span className={cn('flex min-w-0 flex-1 flex-col border-b py-2.5 pr-3.5 group-last/row:border-0', selected && 'border-transparent')}>
					<span className="flex items-baseline gap-2">
						<span className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">{entry.title}</span>
						<time dateTime={new Date(entry.at).toISOString()} className={cn('shrink-0 text-[0.8125rem] tabular-nums', quiet)}>{time(entry.at)}</time>
					</span>
					<span className="truncate text-[0.8125rem]/5">{who}</span>
					{what && <span className={cn('line-clamp-2 text-[0.8125rem]/5 break-words', quiet)}>{what}</span>}
				</span>
			</button>
		</li>
	);
}

export function Log() {
	const { id, admin } = useGuild();
	const clock = useClock();
	const isWide = useIsWide();
	const { search, time, filter } = useFilters();
	const [selected, setSelected] = useState<number | null>(null);
	const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage, isFetchNextPageError, isPlaceholderData } = useLog(id, search, admin);
	const settings = <Link to={`/servers/${id}/log/settings`} className={cn(buttonVariants())}>打开日志设定</Link>;

	if (!admin) {
		return <Notice icon={<Lock />} title="只有拥有者和管理员能看记录" action={settings}>记录里有每个频道被删的讯息，包括你可能看不到的频道。你仍然可以设定日志发到哪里。</Notice>;
	}
	if (data?.pages[0].keepDays === 0) {
		return <Notice icon={<Archive />} title="没有保存记录" action={settings}>这个服务器关掉了保存，日志只发到 Discord。在设定里打开，之后的记录就会出现在这里。</Notice>;
	}

	const entries = data?.pages.flatMap((page) => page.entries) ?? [];
	const [today, yesterday] = [clock.date(Date.now()), clock.date(Date.now() - DAY_MS)];
	const headingOf = (date: string, at: number) => {
		if (date === today) return '今天';
		if (date === yesterday) return '昨天';
		return date.slice(0, 4) === today.slice(0, 4) ? clock.day(at) : clock.fullDay(at);
	};
	const days = new Map<string, LogEntry[]>();
	for (const entry of entries) {
		const day = clock.date(entry.at);
		days.set(day, [...days.get(day) ?? [], entry]);
	}
	// Beside the list there is always one open; on a phone only when asked for.
	const open = entries.find((entry) => entry.id === selected) ?? (isWide ? entries[0] : undefined);
	const nameOf = (person: string) => entries.find(({ names }) => names[person])?.names[person] ?? person;
	const onPerson = (person: string) => {
		setSelected(null);
		filter({ q: person });
	};
	const isFiltered = Object.keys(search).length > 0;
	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-2.5">
				{/* key: what was searched another way, by pressing a name, starts the field anew */}
				<div className="flex min-w-full flex-1 gap-2.5 sm:min-w-80">
					<SearchField key={PERSON.test(search.q ?? '') ? search.q : 'text'} q={search.q ?? ''} nameOf={nameOf} onSearch={(q) => filter({ q })} />
					<Select<Time>
						label="时间"
						value={time}
						shown={TIMES.find(([value]) => value === time)![1]}
						groups={[{ options: TIMES.map(([value, label]) => ({ value, label })) }]}
						onChange={(next) => filter({ time: next === 'any' ? '' : next, from: '', to: '' })}
						className="shrink-0"
					/>
				</div>
				<Segmented<LogCategory | 'all'>
					label="类别"
					className="w-full sm:w-fit"
					value={(search.category as LogCategory | undefined) ?? 'all'}
					options={[{ value: 'all', label: '全部' }, ...Object.entries(CATEGORIES).map(([value, { name }]) => ({ value: value as LogCategory, label: name }))]}
					onChange={(next) => filter({ category: next === 'all' ? '' : next })}
				/>
				{time === 'custom' && (
					<div className="flex w-full items-center gap-2 text-sm text-muted-foreground">
						<Input type="date" aria-label="从哪一天" value={search.from ?? ''} max={search.to} onChange={(event) => filter({ from: event.target.value })} className="w-38" />
						到
						<Input type="date" aria-label="到哪一天" value={search.to ?? ''} min={search.from} onChange={(event) => filter({ to: event.target.value })} className="w-38" />
					</div>
				)}
			</div>
			{!data && (error ? <Failed onRetry={refetch} /> : <Skeleton className="h-96 rounded-[1.125rem]" />)}
			{data && !entries.length && (isFiltered
				? <Notice icon={<Search />} title="没有结果" action={<Button variant="outline" onClick={() => filter({ category: '', q: '', time: '', from: '', to: '' })}>清除条件</Button>}>换个词，或放宽类别和时间。</Notice>
				: <Notice icon={<ScrollText />} title="还没有记录">开启日志之后，服务器里发生的事会出现在这里。</Notice>)}
			{entries.length > 0 && (
				<div className={cn('grid items-start gap-5 transition-opacity lg:grid-cols-[minmax(20rem,5fr)_minmax(0,7fr)]', isPlaceholderData && 'opacity-50')}>
					<div className="flex min-w-0 flex-col gap-5">
						{[...days].map(([day, found]) => (
							<section key={day}>
								<h2 className="mb-2 px-3.5 text-[0.8125rem] font-medium text-muted-foreground">{headingOf(day, found[0].at)}</h2>
								<ul className="overflow-hidden rounded-[1.125rem] bg-card">{found.map((entry) => <EntryRow key={entry.id} entry={entry} selected={isWide && entry === open} onSelect={() => setSelected(entry.id)} />)}</ul>
							</section>
						))}
						{isFetchNextPageError && <p role="alert" className="text-center text-sm text-destructive">没有读到更早的记录，再按一次试试。</p>}
						{hasNextPage && <Button variant="outline" className="self-center" disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>更早的记录</Button>}
					</div>
					{isWide && open && (
						<section aria-label="详细内容" className="sticky top-6 mt-7 max-h-[calc(100svh-3rem)] overflow-y-auto rounded-[1.125rem] bg-card p-6">
							<Detail key={open.id} entry={open} guildId={id} onPerson={onPerson} />
						</section>
					)}
				</div>
			)}
			{!isWide && <Sheet open={Boolean(open)} title="详细内容" onClose={() => setSelected(null)}>{open && <Detail key={open.id} entry={open} guildId={id} onPerson={onPerson} />}</Sheet>}
		</div>
	);
}
