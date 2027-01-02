import { TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { Failed } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ApiError, type LogCategory, type LogChannel, type LogSettings as Settings, useChangeLog, useLogSettings } from '@/lib/api';
import { useGuild } from '@/pages/server';

const ABOUT: Record<LogCategory, string> = {
	messages: '删除、编辑、批量删除、置顶',
	members: '加入、离开、改名、昵称和身分组变更',
	moderation: '踢出、封禁、禁言、移动语音、AutoMod',
	voice: '进入、离开、切换语音频道',
	server: '频道、身分组、权限、邀请、表情等设置变更',
};
const GAPS: Record<Settings['gaps'][number], string> = {
	auditLog: 'bot 没有「查看审核日志」权限：管理、服务器变更、昵称和身分组变更都记不到，也不知道讯息是谁删的。在 Discord 的身分组设置里给 bot 这个权限。',
	content: '这个 bot 没有开启读取讯息内容：看得到讯息被删，看不到原文，也不记编辑。要由架设 bot 的人开启。',
	members: '这个 bot 没有开启成员事件：不记加入、离开和改名。要由架设 bot 的人开启。',
};
const PROBLEMS: Record<string, string> = {
	missingPermissions: 'bot 在那个频道缺少权限，先到 Discord 的频道设置里补上。',
	tooMany: '最多排除 50 个频道。',
	badRequest: '这个频道不能用，可能刚被删掉。重新整理再试。',
	adminsOnly: '只有拥有者和管理员能改这一项。',
	signedOut: '登录过期了，请重新登录。',
	notFound: '你现在没有这个服务器的「管理服务器」权限，或 bot 已经不在里面。',
};
const MIXED = 'mixed';
const unseen = '看不到的频道';

function Problem({ error }: { error: unknown }) {
	if (!error) return null;
	return <p role="alert" className="text-xs text-destructive">{(error instanceof ApiError && PROBLEMS[error.code]) || '没有成功，过一会儿再试。'}</p>;
}

// Channels under the name of their category, in Discord's order.
function ChannelOptions({ channels, label }: { channels: LogChannel[]; label: (channel: LogChannel) => string }) {
	const groups = new Map<string | null, LogChannel[]>();
	for (const channel of channels) groups.set(channel.parent, [...groups.get(channel.parent) ?? [], channel]);
	return [...groups].map(([parent, members]) => {
		const options = members.map((channel) => <option key={channel.id} value={channel.id} disabled={Boolean(channel.missing?.length)}>{label(channel)}</option>);
		return parent === null ? options : <optgroup key={parent} label={parent}>{options}</optgroup>;
	});
}

// One line: what is logged, and the channel it goes to. Saves when chosen.
function Destination({ guildId, categories, name, about, settings }: { guildId: string; categories: LogCategory[]; name: string; about: string; settings: Settings }) {
	const save = useChangeLog(guildId);
	const now = settings.categories.filter((category) => categories.includes(category.id)).map(({ channel }) => channel);
	const same = now.every((channel) => channel?.id === now[0]?.id);
	const value = same ? now[0]?.id ?? '' : MIXED;
	const pending = save.isPending && save.variables && 'channelId' in save.variables ? save.variables.channelId ?? '' : null;
	const channels = settings.channels.filter((channel) => channel.missing);
	const chosen = channels.find((channel) => channel.id === value);
	const id = `log-${categories.join('-')}`;
	return (
		<div className="grid items-center gap-x-4 gap-y-1.5 py-3 sm:grid-cols-[1fr_16rem]">
			<div>
				<label htmlFor={id} className="text-sm font-medium">{name}</label>
				<p className="text-xs text-muted-foreground">{about}</p>
			</div>
			<NativeSelect id={id} value={pending ?? value} disabled={save.isPending} onChange={(event) => save.mutate({ categories, channelId: event.target.value || null })}>
				<option value="">不记录</option>
				{value === MIXED && <option value={MIXED} disabled>各类不同</option>}
				{value && value !== MIXED && !chosen && <option value={value}>{unseen}</option>}
				<ChannelOptions channels={channels} label={(channel) => `# ${channel.name}${channel.missing?.length ? `（bot 缺少：${channel.missing.join('、')}）` : ''}`} />
			</NativeSelect>
			<div className="sm:col-span-2 empty:hidden">
				{Boolean(chosen?.missing?.length) && <p className="text-xs text-destructive">现在发不出去，bot 在 #{chosen!.name} 缺少：{chosen!.missing!.join('、')}。</p>}
				<Problem error={save.error} />
			</div>
		</div>
	);
}

function Destinations({ guildId, settings }: { guildId: string; settings: Settings }) {
	const open = settings.channels.filter((channel) => channel.public && settings.categories.some(({ channel: used }) => used?.id === channel.id));
	return (
		<Card>
			<CardHeader>
				<CardTitle className="font-semibold"><h2>日志发到哪里</h2></CardTitle>
				<CardDescription>每一类可以发到不同的文字频道，选好就生效。</CardDescription>
			</CardHeader>
			<CardContent className="divide-y">
				<Destination guildId={guildId} settings={settings} categories={settings.categories.map(({ id }) => id)} name="全部" about="一次设好下面五类" />
				{settings.categories.map(({ id, name }) => <Destination key={id} guildId={guildId} settings={settings} categories={[id]} name={name} about={ABOUT[id]} />)}
				{open.length > 0 && (
					<p className="flex gap-2 pt-3 text-sm">
						<TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
						所有人都看得到 {open.map(({ name }) => `#${name}`).join('、')}。日志里会有被删的讯息，包括非公开频道的，建议改成只有管理员看得到。
					</p>
				)}
			</CardContent>
		</Card>
	);
}

const MARKS: Record<LogChannel['kind'], string> = { text: '# ', voice: '语音 ', category: '整个分类 ', forum: '论坛 ' };

function Ignored({ guildId, settings }: { guildId: string; settings: Settings }) {
	const save = useChangeLog(guildId);
	const known = new Map(settings.channels.map((channel) => [channel.id, channel]));
	const left = settings.channels.filter(({ id }) => !settings.ignored.some((one) => one.id === id)).map((channel) => ({ ...channel, missing: null }));
	const label = (id: string) => (known.has(id) ? MARKS[known.get(id)!.kind] + known.get(id)!.name : unseen);
	return (
		<Card>
			<CardHeader>
				<CardTitle className="font-semibold"><h2>不记录的频道</h2></CardTitle>
				<CardDescription>不记这些频道的讯息和语音，底下的频道和讨论串也一起排除。</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				{settings.ignored.length > 0 && (
					<ul className="flex flex-wrap gap-2">
						{settings.ignored.map(({ id }) => (
							<li key={id} className="flex max-w-full items-center gap-1 rounded-lg bg-muted py-0.5 pr-0.5 pl-2.5 text-sm">
								<span className="truncate">{label(id)}</span>
								<Button variant="ghost" size="icon-xs" aria-label={`重新记录 ${label(id)}`} disabled={save.isPending} onClick={() => save.mutate({ ignore: id, on: false })}><X /></Button>
							</li>
						))}
					</ul>
				)}
				<NativeSelect aria-label="加入不记录的频道" value="" disabled={save.isPending} onChange={(event) => save.mutate({ ignore: event.target.value, on: true })} className="sm:max-w-64">
					<option value="" disabled>加入频道或分类…</option>
					<ChannelOptions channels={left} label={({ id }) => label(id)} />
				</NativeSelect>
				<Problem error={save.error} />
			</CardContent>
		</Card>
	);
}

function Keeping({ guildId, settings: { keepDays, keepChoices, isAdmin } }: { guildId: string; settings: Settings }) {
	const save = useChangeLog(guildId);
	// Waits for a yes: these entries are gone for good.
	const [asking, setAsking] = useState<number | null>(null);
	const choose = (days: number) => {
		if (days < keepDays) return setAsking(days);
		setAsking(null);
		if (days !== keepDays) save.mutate({ keepDays: days });
	};
	return (
		<Card>
			<CardHeader>
				<CardTitle className="font-semibold"><h2>网页上的记录</h2></CardTitle>
				<CardDescription>把日志（包括被删讯息的原文）存在 bot 的服务器上，让拥有者和管理员在网页搜索。过期自动删除，bot 离开服务器时全部删除。</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col items-start gap-3">
				<ToggleGroup variant="outline" size="sm" spacing={0} aria-label="保存多久" disabled={!isAdmin || save.isPending} value={[String(asking ?? keepDays)]} onValueChange={([next]) => next && choose(Number(next))}>
					{[0, ...keepChoices].map((days) => <ToggleGroupItem key={days} value={String(days)} className="px-3!">{days ? `${days} 天` : '不保存'}</ToggleGroupItem>)}
				</ToggleGroup>
				{!isAdmin && <p className="text-sm text-muted-foreground">只有拥有者和管理员能改这一项。</p>}
				{asking !== null && (
					<div role="alert" className="flex flex-wrap items-center gap-2">
						<span className="text-sm">{asking ? `超过 ${asking} 天的记录会马上删除，无法恢复。` : '保存的记录会马上全部删除，无法恢复。发到 Discord 的不受影响。'}</span>
						<Button variant="destructive" size="sm" autoFocus onClick={() => {
							save.mutate({ keepDays: asking });
							setAsking(null);
						}}>
							删除
						</Button>
						<Button variant="ghost" size="sm" onClick={() => setAsking(null)}>取消</Button>
					</div>
				)}
				<Problem error={save.error} />
			</CardContent>
		</Card>
	);
}

export function LogSettings() {
	const { id } = useGuild();
	const { data: settings, isError, refetch } = useLogSettings(id);
	if (!settings) return isError ? <Failed onRetry={refetch} /> : <Skeleton className="h-96 rounded-xl" />;
	return (
		<div className="flex flex-col gap-4">
			<h1 className="sr-only">日志设定</h1>
			{settings.gaps.length > 0 && (
				<ul className="flex flex-col gap-2 rounded-xl px-4 py-3 text-sm ring-1 ring-foreground/15">
					{settings.gaps.map((gap) => <li key={gap} className="flex gap-2"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{GAPS[gap]}</li>)}
				</ul>
			)}
			<div className="grid items-start gap-4 lg:grid-cols-2">
				<Destinations guildId={id} settings={settings} />
				<div className="flex flex-col gap-4">
					<Ignored guildId={id} settings={settings} />
					<Keeping guildId={id} settings={settings} />
				</div>
			</div>
		</div>
	);
}
