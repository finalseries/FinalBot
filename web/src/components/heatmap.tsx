import { useState } from 'react';
import { METRICS, type Metric } from '@/lib/metrics';

const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

// One hue, stronger for more. Empty hours stay grey, so "a little" is never mistaken for "none".
function shade(value: number, highest: number, color: string) {
	if (!value) return 'var(--muted)';
	return `color-mix(in oklab, ${color} ${Math.round(18 + 82 * (value / highest))}%, var(--card))`;
}

export function Heatmap({ metric, grid }: { metric: Metric; grid: number[][] }) {
	const { format, color, label } = METRICS[metric];
	const highest = Math.max(...grid.flat());
	const busiestDay = grid.findIndex((row) => row.includes(highest));
	const busiest = { day: busiestDay, hour: grid[busiestDay].indexOf(highest) };
	const [picked, setPicked] = useState<{ day: number; hour: number } | null>(null);
	const shown = picked ?? busiest;
	return (
		<div className="flex flex-col gap-3">
			<div className="text-sm" aria-live="polite">
				<span className="text-muted-foreground">{picked ? '' : '最热闹：'}{DAYS[shown.day]} {clock(shown.hour)}–{clock((shown.hour + 1) % 24)}</span>
				{' '}
				<span className="font-medium tabular-nums">{format(grid[shown.day][shown.hour])}</span>
			</div>
			<table className="w-full table-fixed border-separate border-spacing-px text-xs sm:border-spacing-0.5" onPointerLeave={() => setPicked(null)}>
				<caption className="sr-only">一周里每个小时的{label}</caption>
				<thead>
					<tr>
						<td className="w-9" />
						{HOURS.map((hour) => <th key={hour} scope="col" className="font-normal text-muted-foreground tabular-nums">{hour % 3 === 0 ? hour : <span className="sr-only">{hour}</span>}</th>)}
					</tr>
				</thead>
				<tbody>
					{grid.map((row, day) => (
						<tr key={DAYS[day]}>
							<th scope="row" className="text-left font-normal whitespace-nowrap text-muted-foreground">{DAYS[day]}</th>
							{row.map((value, hour) => (
								<td
									key={hour}
									className="h-6 rounded-xs transition-colors sm:rounded-sm hover:ring-2 hover:ring-foreground/60"
									style={{ backgroundColor: shade(value, highest, color) }}
									onPointerEnter={() => setPicked({ day, hour })}
									onPointerDown={() => setPicked({ day, hour })}
								>
									<span className="sr-only">{format(value)}</span>
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
			<div className="flex items-center gap-2 text-xs text-muted-foreground" aria-hidden>
				少
				<div className="h-2 w-24 rounded-full" style={{ background: `linear-gradient(to right, ${shade(1, 1e9, color)}, ${color})` }} />
				多
			</div>
		</div>
	);
}
