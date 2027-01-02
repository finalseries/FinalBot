import { Link } from 'react-router';
import { DailyChart } from '@/components/daily-chart';
import { Panel } from '@/components/panel';
import { Ranking } from '@/components/ranking';
import { Change, StatTile } from '@/components/stat-tile';
import { buttonVariants } from '@/components/ui/button';
import { type Overview as Numbers, type TopKind, useOverview, useTop } from '@/lib/api';
import { formatCount, formatDuration } from '@/lib/format';
import { METRICS, type Metric } from '@/lib/metrics';
import { useDays } from '@/lib/range';
import { useGuild } from '@/pages/server';

const LEADERS = 5;

// Comparing with days before the counting began would show growth that never happened.
export function hasPrevious({ since, days }: Numbers) {
	return Date.parse(since) <= Date.now() - days * 2 * 24 * 60 * 60 * 1000;
}

function Members({ members: { change, joins, leaves } }: { members: Numbers['members'] }) {
	const parts = [];
	if (joins !== null && leaves !== null) parts.push(`加入 ${formatCount(joins)}，离开 ${formatCount(leaves)}`);
	else if (change !== null) parts.push(change === 0 ? '人数没有变化' : `${change > 0 ? '多了' : '少了'} ${formatCount(Math.abs(change))} 人`);
	return <>{parts.join('，')}</>;
}

function Online({ members: { onlinePeak, idleAverage, dndAverage } }: { members: Numbers['members'] }) {
	const parts = [];
	if (onlinePeak !== null) parts.push(`最多 ${formatCount(onlinePeak)}`);
	if (idleAverage !== null && dndAverage !== null) parts.push(`平均闲置 ${formatCount(idleAverage)}、勿扰 ${formatCount(dndAverage)}`);
	return <>{parts.join('，')}</>;
}

// Only bots with the Presence intent see games. Where there are none the page can't say why, so it says nothing.
function Games({ guildId, days }: { guildId: string; days: number }) {
	const query = useTop(guildId, 'activities', days);
	if (!query.isError && !query.data?.length) return null;
	return (
		<Panel title="玩最多的游戏" description="前 50 名，大家玩的时间加起来" query={query} height="max-h-96" isEmpty={(rows) => !rows.length}>
			{(rows) => <Ranking kind="activities" rows={rows} format={formatDuration} color="var(--muted-foreground)" searchable />}
		</Panel>
	);
}

function Leaders({ guildId, days, kind, title, format, color, more }: { guildId: string; days: number; kind: TopKind; title: string; format: (value: number) => string; color: string; more?: string }) {
	return (
		<Panel
			title={title}
			query={useTop(guildId, kind, days)}
			isEmpty={(rows) => !rows.length}
			height="h-48"
			action={more && <Link to={more} className={buttonVariants({ variant: 'ghost', size: 'xs', className: 'text-tint' })}>看全部</Link>}
		>
			{(rows) => <Ranking kind={kind} rows={rows.slice(0, LEADERS)} format={format} color={color} />}
		</Panel>
	);
}

export function Overview() {
	const { id } = useGuild();
	const { days } = useDays();
	const overview = useOverview(id, days);
	const { data } = overview;
	const compare = (now: number, before: number) => (data && hasPrevious(data) ? <Change now={now} before={before} days={data.days} /> : '还没有更早的资料可以比较');
	const metrics: Metric[] = ['messages', 'voice'];
	return (
		<div className="flex flex-col gap-4">
			<div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
				<StatTile label="讯息" value={data && formatCount(data.messages)}>{data && compare(data.messages, data.previous.messages)}</StatTile>
				<StatTile label="语音时间" value={data && formatDuration(data.voiceSeconds)}>{data && compare(data.voiceSeconds, data.previous.voiceSeconds)}</StatTile>
				<StatTile label="活跃成员" value={data && formatCount(data.activeUsers)}>发过讯息或进过语音</StatTile>
				<StatTile label="成员" value={data && (data.members.count === null ? '—' : formatCount(data.members.count))}>{data && <Members members={data.members} />}</StatTile>
				<StatTile label="平均在线" className="col-span-2 lg:col-span-1" value={data && (data.members.onlineAverage === null ? '—' : formatCount(data.members.onlineAverage))}>{data && <Online members={data.members} />}</StatTile>
			</div>
			<div className="grid gap-4 lg:grid-cols-2">
				{metrics.map((metric) => (
					<Panel key={metric} title={`每日${METRICS[metric].label}（${METRICS[metric].unit}）`} query={overview} height="h-60" isEmpty={(numbers) => !numbers[METRICS[metric].field]}>
						{(numbers) => <DailyChart metric={metric} daily={numbers.daily} />}
					</Panel>
				))}
				{metrics.map((metric) => (
					<Leaders
						key={metric}
						guildId={id}
						days={days}
						kind={METRICS[metric].users}
						title={`${METRICS[metric].label}最多的成员`}
						format={METRICS[metric].format}
						color={METRICS[metric].color}
						more={`/servers/${id}/${metric}${days === 14 ? '' : `?days=${days}`}`}
					/>
				))}
			</div>
			<Games guildId={id} days={days} />
		</div>
	);
}
