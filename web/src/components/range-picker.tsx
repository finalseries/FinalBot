import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { RANGES, useDays } from '@/lib/range';

export function RangePicker() {
	const { days, setDays } = useDays();
	return (
		<ToggleGroup
			variant="outline"
			size="sm"
			spacing={0}
			aria-label="时间范围"
			value={[String(days)]}
			// Pressing the chosen one again would leave none chosen.
			onValueChange={([next]) => next && setDays(Number(next))}
		>
			{RANGES.map((range) => <ToggleGroupItem key={range} value={String(range)} className="px-3!">{range} 天</ToggleGroupItem>)}
		</ToggleGroup>
	);
}
