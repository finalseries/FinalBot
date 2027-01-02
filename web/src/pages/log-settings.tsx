import { Archive, CircleMinus, CirclePlus, Clock, Layers, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Group, IconTile, Row } from '@/components/group-list';
import { Failed } from '@/components/states';
import { Confirm } from '@/components/ui/confirm';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiError, type LogCategory, type LogChannel, type LogSettings as Settings, useChangeLog, useLogSettings } from '@/lib/api';
import { CATEGORIES } from '@/lib/log';
import { useGuild } from '@/pages/server';

const GAPS: Record<Settings['gaps'][number], [string, string]> = {
	auditLog: ['bot 看不到审核日志', '管理、服务器变更、昵称和身分组变更都记不到，也不知道讯息是谁删的。在 Discord 给 bot 的身分组「查看审核日志」权限。'],
	content: ['读不到讯息内容', '看得到讯息被删，看不到原文，也不记编辑。要由架设 bot 的人开启。'],
	members: ['收不到成员事件', '不记加入、离开和改名。要由架设 bot 的人开启。'],
};
const PROBLEMS: Record<string, string> = {
	missingPermissions: 'bot 在那个频道缺少权限，先到 Discord 的频道设置里补上。',
	tooMany: '最多排除 50 个频道。',
	badRequest: '这个频道不能用，可能刚被删掉。重新整理再试。',
	adminsOnly: '只有拥有者和管理员能改这一项。',
	signedOut: '登录过期了，请重新登录。',
	notFound: '你现在没有这个服务器的「管理服务器」权限，或 bot 已经不在里面。',
};
const OFF = 'off';
const MIXED = 'mixed';
const FOREVER = -1;
const UNSEEN = '看不到的频道';
const MARKS: Record<LogChannel['kind'], string> = { text: '#', voice: '语音：', category: '整个分类：', forum: '论坛：' };
const labelOf = ({ kind, name }: LogChannel) => MARKS[kind] + name;

function Problem({ error }: { error: unknown }) {
	if (!error) return null;
	return <p role="alert" className="text-destructive">{(error instanceof ApiError && PROBLEMS[error.code]) || '没有成功，过一会儿再试。'}</p>;
}

// Channels under the name of their category, in Discord's order.
function byParent(channels: LogChannel[]) {
	const groups = new Map<string | null, LogChannel[]>();
	for (const channel of channels) groups.set(channel.parent, [...groups.get(channel.parent) ?? [], channel]);
	return [...groups].map(([name, members]) => ({
		name,
		options: members.map((channel) => ({
			value: channel.id,
			label: labelOf(channel),
			note: channel.missing?.length ? `bot 缺少：${channel.missing.join('、')}` : undefined,
			disabled: Boolean(channel.missing?.length),
		})),
	}));
}

type Save = ReturnType<typeof useChangeLog>;

// The pop-up button of one row: the channel these categories go to. Saves when chosen.
function Destination({ save, name, categories, settings }: { save: Save; name: string; categories: LogCategory[]; settings: Settings }) {
	const now = settings.categories.filter(({ id }) => categories.includes(id)).map(({ channel }) => channel);
	const waiting = save.isPending && 'categories' in save.variables && categories.every((one) => 'categories' in save.variables && save.variables.categories.includes(one)) ? save.variables.channelId ?? OFF : null;
	const value = waiting ?? (now.every((channel) => channel?.id === now[0]?.id) ? now[0]?.id ?? OFF : MIXED);
	const channels = settings.channels.filter(({ missing }) => missing);
	const chosen = channels.find(({ id }) => id === value);
	return (
		<Select
			plain
			label={`${name}发到哪里`}
			value={value}
			shown={value === OFF ? '不记录' : value === MIXED ? '各不相同' : chosen ? labelOf(chosen) : UNSEEN}
			groups={[{ options: [{ value: OFF, label: '不记录' }] }, ...byParent(channels)]}
			disabled={save.isPending}
			onChange={(next) => save.mutate({ categories, channelId: next === OFF ? null : next })}
			className="max-w-[55%]"
		/>
	);
}

function Destinations({ guildId, settings }: { guildId: string; settings: Settings }) {
	const save = useChangeLog(guildId);
	const used = settings.channels.filter(({ id }) => settings.categories.some(({ channel }) => channel?.id === id));
	const open = used.filter((channel) => channel.public);
	const broken = used.filter(({ missing }) => missing?.length);
	return (
		<>
			<Group>
				<Row icon={<IconTile color="#8e8e93"><Layers /></IconTile>} title="全部类别" note="一次设好下面五类">
					<Destination save={save} name="全部类别" categories={settings.categories.map(({ id }) => id)} settings={settings} />
				</Row>
			</Group>
			<Group
				title="每一类发到哪里"
				footer={(save.isError || open.length > 0 || broken.length > 0) && (
					<>
						<Problem error={save.error} />
						{broken.map((channel) => <p key={channel.id} className="text-destructive">{labelOf(channel)} 现在发不出去，bot 缺少：{channel.missing!.join('、')}。</p>)}
						{open.length > 0 && <p>所有人都看得到 {open.map(labelOf).join('、')}。日志里会有被删的讯息，包括非公开频道的，建议改成只有管理员看得到。</p>}
					</>
				)}
			>
				{settings.categories.map(({ id }) => {
					const { name, about, icon: Icon, color } = CATEGORIES[id];
					return <Row key={id} icon={<IconTile color={color}><Icon /></IconTile>} title={name} note={about}><Destination save={save} name={name} categories={[id]} settings={settings} /></Row>;
				})}
			</Group>
		</>
	);
}

function Ignored({ guildId, settings }: { guildId: string; settings: Settings }) {
	const save = useChangeLog(guildId);
	const known = new Map(settings.channels.map((channel) => [channel.id, channel]));
	const left = settings.channels.filter(({ id }) => !settings.ignored.some((one) => one.id === id)).map((channel) => ({ ...channel, missing: null }));
	return (
		<Group title="不记录的频道" footer={<><Problem error={save.error} /><p>不记这些频道的讯息和语音，底下的频道和讨论串也一起排除。{!settings.isAdmin && '你看不到的频道，只有拥有者和管理员能重新记录。'}</p></>}>
			{settings.ignored.map(({ id }) => {
				const label = known.has(id) ? labelOf(known.get(id)!) : UNSEEN;
				return (
					<Row
						key={id}
						title={label}
						icon={<button type="button" aria-label={`重新记录 ${label}`} disabled={save.isPending || !(known.has(id) || settings.isAdmin)} onClick={() => save.mutate({ ignore: id, on: false })} className="rounded-full text-[#ff3b30] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"><CircleMinus className="size-5.5" aria-hidden /></button>}
					/>
				);
			})}
			<Row icon={<CirclePlus className="size-5.5 text-[#34c759]" aria-hidden />} title="加入频道或分类">
				<Select plain label="加入不记录的频道" value={null} shown="选择" groups={byParent(left)} disabled={save.isPending || !left.length} onChange={(id) => save.mutate({ ignore: id, on: true })} />
			</Row>
		</Group>
	);
}

// Forever is longer than any number of days.
const length = (days: number) => (days === FOREVER ? Infinity : days);

function Keeping({ guildId, settings: { keepDays, keepChoices, keepDefault, isAdmin } }: { guildId: string; settings: Settings }) {
	const save = useChangeLog(guildId);
	// Waits for a yes: these entries are gone for good.
	const [asking, setAsking] = useState(false);
	const [wanted, setWanted] = useState(0);
	const nameOf = (days: number) => keepChoices.find((choice) => choice.days === days)?.name ?? '';
	const now = save.isPending && 'keepDays' in save.variables ? save.variables.keepDays : keepDays;
	const choose = (days: number) => {
		if (length(days) >= length(keepDays)) return save.mutate({ keepDays: days });
		setWanted(days);
		setAsking(true);
	};
	return (
		<Group
			title="网页上的记录"
			footer={(
				<>
					<Problem error={save.error} />
					<p>记录包括被删讯息的原文，存在 bot 的服务器上，只有拥有者和管理员看得到。bot 离开服务器时全部删除。</p>
					{!isAdmin && <p>只有拥有者和管理员能改这一项。</p>}
				</>
			)}
		>
			<Row icon={<IconTile color="#0a84ff"><Archive /></IconTile>} title="保存记录" note="可以在网页搜索以前的日志">
				<Switch aria-label="保存记录" checked={now !== 0} disabled={!isAdmin || save.isPending} onCheckedChange={(on) => choose(on ? keepDefault : 0)} />
			</Row>
			{now !== 0 && (
				<Row icon={<IconTile color="#ff9500"><Clock /></IconTile>} title="保存多久">
					<Select plain label="保存多久" value={now} shown={nameOf(now)} groups={[{ options: keepChoices.map(({ days, name }) => ({ value: days, label: name })) }]} disabled={!isAdmin || save.isPending} onChange={(days) => days !== keepDays && choose(days)} />
				</Row>
			)}
			<Confirm
				open={asking}
				title={wanted ? `只保存 ${nameOf(wanted)}？` : '不再保存记录？'}
				action="删除"
				onClose={() => setAsking(false)}
				onConfirm={() => {
					// The second click of a double click, while it fades out.
					if (!asking) return;
					save.mutate({ keepDays: wanted });
					setAsking(false);
				}}
			>
				{wanted ? '更早的记录会马上删除，无法恢复。' : '网页上的记录会马上全部删除，无法恢复。已经发到 Discord 的不受影响。'}
			</Confirm>
		</Group>
	);
}

export function LogSettings() {
	const { id } = useGuild();
	const { data: settings, isError, refetch } = useLogSettings(id);
	if (!settings) return isError ? <Failed onRetry={refetch} /> : <Skeleton className="h-96 rounded-[1.125rem]" />;
	return (
		<div className="flex flex-col gap-7">
			{settings.gaps.length > 0 && (
				<Group>
					{settings.gaps.map((gap) => <Row key={gap} icon={<IconTile color="#ff9500"><TriangleAlert /></IconTile>} title={GAPS[gap][0]} note={GAPS[gap][1]} />)}
				</Group>
			)}
			<Destinations guildId={id} settings={settings} />
			<Ignored guildId={id} settings={settings} />
			<Keeping guildId={id} settings={settings} />
		</div>
	);
}
