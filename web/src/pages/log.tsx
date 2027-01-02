import { Archive, FileText, Lock, ScrollText, Search, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { cn } from 'cn';
import { LogText } from '@/components/log-text';
import { Failed, Notice } from '@/components/states';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { type LogCategory, type LogEntry, type LogSearch, useLog, useLogFile } from '@/lib/api';
import { useClock } from '@/lib/time-zone';
import { useGuild } from '@/pages/server';

const CATEGORIES: Record<LogCategory, string> = { messages: '讯息', members: '成员', moderation: '管理', voice: '语音', server: '服务器' };
const ALL = 'all';
const FILTERS = ['category', 'q', 'from', 'to'] as const;

// The filters are in the address, so going back and sharing a link work.
function useSearch() {
	const [params, setParams] = useSearchParams();
	const search: LogSearch = {};
	for (const name of FILTERS) {
		const value = params.get(name);
		if (value) search[name] = value;
	}
	const filter = (change: LogSearch) => setParams((current) => {
		const next = new URLSearchParams(current);
		for (const [name, value] of Object.entries(change)) {
			if (value) next.set(name, value);
			else next.delete(name);
		}
		return next;
	});
	return { search, filter };
}

function Filters({ search, filter }: ReturnType<typeof useSearch>) {
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		filter({ q: String(new FormData(event.currentTarget).get('q')).trim() });
	};
	return (
		<div className="flex flex-wrap items-end gap-x-4 gap-y-3">
			<form role="search" onSubmit={submit} className="flex min-w-60 flex-1 gap-2">
				{/* key: shows what was searched another way, by pressing a name */}
				<Input key={search.q} name="q" type="search" defaultValue={search.q} maxLength={100} aria-label="搜索记录" placeholder="成员、频道、ID 或内容" autoComplete="off" />
				<Button type="submit" variant="outline" size="icon" aria-label="搜索"><Search /></Button>
			</form>
			<div className="flex items-center gap-2 text-sm text-muted-foreground">
				<Input type="date" aria-label="从哪一天" value={search.from ?? ''} max={search.to} onChange={(event) => filter({ from: event.target.value })} className="w-36" />
				到
				<Input type="date" aria-label="到哪一天" value={search.to ?? ''} min={search.from} onChange={(event) => filter({ to: event.target.value })} className="w-36" />
			</div>
			<ToggleGroup variant="outline" size="sm" spacing={0} aria-label="类别" value={[search.category ?? ALL]} onValueChange={([next]) => next && filter({ category: next === ALL ? '' : next })}>
				{Object.entries({ [ALL]: '全部', ...CATEGORIES }).map(([value, name]) => <ToggleGroupItem key={value} value={value} className="px-2.5!">{name}</ToggleGroupItem>)}
			</ToggleGroup>
			{Object.keys(search).length > 0 && <Button variant="ghost" size="sm" onClick={() => filter({ category: '', q: '', from: '', to: '' })}><X />清除条件</Button>}
		</div>
	);
}

function DeletedMessages({ guildId, entry }: { guildId: string; entry: number }) {
	const [open, setOpen] = useState(false);
	const { data, isError, refetch } = useLogFile(guildId, entry, open);
	return (
		<div className="mt-2 flex flex-col items-start gap-2">
			<Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}><FileText />{open ? '收起原文' : '看原文'}</Button>
			{open && isError && <p role="alert" className="text-sm text-destructive">读不到原文。<button type="button" onClick={() => refetch()} className="underline underline-offset-4">再试一次</button></p>}
			{open && !data && !isError && <Skeleton className="h-24 w-full" />}
			{open && data && <pre className="max-h-96 w-full overflow-auto rounded-lg bg-muted px-3 py-2 font-sans text-sm break-words whitespace-pre-wrap">{data.text}</pre>}
		</div>
	);
}

function Entry({ entry, guildId, onPerson }: { entry: LogEntry; guildId: string; onPerson: (id: string) => void }) {
	const { time } = useClock();
	return (
		<li className="py-3">
			<div className="mb-1.5 flex items-baseline gap-2">
				<span className="size-2 shrink-0 self-center rounded-full" style={{ backgroundColor: `#${entry.color.toString(16).padStart(6, '0')}` }} aria-hidden />
				<h3 className="min-w-0 truncate text-sm font-semibold">{entry.title}</h3>
				<span className="shrink-0 text-xs text-muted-foreground">{CATEGORIES[entry.category]}</span>
				<time dateTime={new Date(entry.at).toISOString()} className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{time(entry.at)}</time>
			</div>
			<div className="pl-4">
				<LogText entry={entry} onPerson={onPerson} />
				{entry.hasFile && <DeletedMessages guildId={guildId} entry={entry.id} />}
			</div>
		</li>
	);
}

export function Log() {
	const { id, admin } = useGuild();
	const { day } = useClock();
	const { search, filter } = useSearch();
	const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage, isFetchNextPageError } = useLog(id, search, admin);
	const settings = <Link to={`/servers/${id}/log/settings`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>打开日志设定</Link>;

	if (!admin) {
		return <Notice icon={<Lock />} title="只有拥有者和管理员能看记录" action={settings}>记录里有每个频道被删的讯息，包括你可能看不到的频道。设定日志发到哪里不需要管理员权限。</Notice>;
	}
	if (data?.pages[0].keepDays === 0) {
		return <Notice icon={<Archive />} title="网页上还没有保存记录" action={settings}>日志默认只发到 Discord。在设定里选择保存几天，之后的记录就能在这里搜索。</Notice>;
	}

	const entries = data?.pages.flatMap((page) => page.entries) ?? [];
	const days = new Map<string, LogEntry[]>();
	for (const entry of entries) {
		const name = day(entry.at);
		days.set(name, [...days.get(name) ?? [], entry]);
	}
	return (
		<div className="flex flex-col gap-4">
			<h1 className="sr-only">日志</h1>
			<Filters search={search} filter={filter} />
			{!data && (error ? <Failed onRetry={refetch} /> : <Skeleton className="h-96 rounded-xl" />)}
			{data && !entries.length && (
				Object.keys(search).length
					? <Notice icon={<Search />} title="没有符合条件的记录" />
					: <Notice icon={<ScrollText />} title="还没有记录">接下来发生的事会出现在这里。</Notice>
			)}
			{[...days].map(([name, found]) => (
				<section key={name} className="flex flex-col gap-2">
					<h2 className="text-sm font-medium text-muted-foreground">{name}</h2>
					<Card className="py-1">
						<CardContent>
							<ul className="divide-y">{found.map((entry) => <Entry key={entry.id} entry={entry} guildId={id} onPerson={(person) => filter({ q: person })} />)}</ul>
						</CardContent>
					</Card>
				</section>
			))}
			{isFetchNextPageError && <p role="alert" className="text-center text-sm text-destructive">没有读到更早的记录，再按一次试试。</p>}
			{hasNextPage && <Button variant="outline" className="self-center" disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>更早的记录</Button>}
		</div>
	);
}
