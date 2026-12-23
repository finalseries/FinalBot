import { DailyChart } from '@/components/daily-chart';
import { Heatmap } from '@/components/heatmap';
import { Panel } from '@/components/panel';
import { Ranking } from '@/components/ranking';
import { Change } from '@/components/stat-tile';
import { useHeatmap, useOverview, useTop } from '@/lib/api';
import { METRICS, type Metric } from '@/lib/metrics';
import { useDays } from '@/lib/range';
import { hasPrevious } from '@/pages/overview';
import { useGuild } from '@/pages/server';

// The messages page and the voice page are the same page about another measure.
export function Activity({ metric }: { metric: Metric }) {
	const { id } = useGuild();
	const { days } = useDays();
	const { label, field, unit, users, channels, format, color } = METRICS[metric];
	const overview = useOverview(id, days);
	const isEmpty = (rows: unknown[]) => !rows.length;
	return (
		<div className="flex flex-col gap-4">
			<Panel title={`每日${label}（${unit}）`} query={overview} height="h-80" isEmpty={(numbers) => !numbers[field]}>
				{(numbers) => (
					<>
						<div className="mb-4 flex flex-wrap items-baseline gap-x-3">
							<span className="text-3xl font-semibold tracking-tight">{format(numbers[field])}</span>
							{hasPrevious(numbers) && <span className="text-xs text-muted-foreground"><Change now={numbers[field]} before={numbers.previous[field]} days={numbers.days} /></span>}
						</div>
						<DailyChart metric={metric} daily={numbers.daily} />
					</>
				)}
			</Panel>
			<Panel title="什么时候最热闹" query={useHeatmap(id, days)} height="min-h-65" isEmpty={(grids) => !grids[field].flat().some(Boolean)}>
				{(grids) => <Heatmap metric={metric} grid={grids[field]} />}
			</Panel>
			<div className="grid gap-4 lg:grid-cols-2">
				<Panel title="成员" description="前 50 名" query={useTop(id, users, days)} height="h-120" isEmpty={isEmpty}>
					{(rows) => <Ranking kind={users} rows={rows} format={format} color={color} searchable />}
				</Panel>
				<Panel title="频道" description="前 50 名" query={useTop(id, channels, days)} height="h-120" isEmpty={isEmpty}>
					{(rows) => <Ranking kind={channels} rows={rows} format={format} color={color} searchable />}
				</Panel>
			</div>
		</div>
	);
}
