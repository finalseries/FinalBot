import { useReducedMotion } from 'motion/react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import type { Overview } from '@/lib/api';
import { formatDay } from '@/lib/format';
import { METRICS, type Metric } from '@/lib/metrics';

interface Point {
	date: string;
	raw: number;
	value: number;
}

function DayTooltip({ metric, active, payload }: { metric: Metric; active?: boolean; payload?: readonly { payload?: Point }[] }) {
	const point = payload?.[0]?.payload;
	if (!active || !point) return null;
	return (
		<div className="rounded-xl bg-popover px-3 py-2 text-xs text-popover-foreground shadow-xl ring-1 shadow-black/15 ring-border backdrop-blur-2xl">
			<div className="text-muted-foreground">{formatDay(point.date, true)}</div>
			<div className="font-medium tabular-nums">{METRICS[metric].format(point.raw)}</div>
		</div>
	);
}

export function DailyChart({ metric, daily }: { metric: Metric; daily: Overview['daily'] }) {
	const { label, field, color, scale, axis } = METRICS[metric];
	const still = useReducedMotion();
	const points: Point[] = daily.map((day) => ({ date: day.date, raw: day[field], value: day[field] * scale }));
	return (
		<ChartContainer config={{ value: { label, color } }} className="aspect-auto min-h-0 w-full flex-1">
			<BarChart data={points} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap="20%" accessibilityLayer>
				<CartesianGrid vertical={false} />
				<XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={(date) => formatDay(date)} />
				<YAxis width={44} tickLine={false} axisLine={false} tickMargin={4} tickCount={4} allowDecimals={metric === 'voice'} tickFormatter={axis} />
				<ChartTooltip content={<DayTooltip metric={metric} />} />
				<Bar dataKey="value" fill="var(--color-value)" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={!still} animationDuration={400} />
			</BarChart>
		</ChartContainer>
	);
}
