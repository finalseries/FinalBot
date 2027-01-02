import { Segmented } from '@/components/segmented';
import { RANGES, useDays } from '@/lib/range';

export function RangePicker() {
	const { days, setDays } = useDays();
	return <Segmented label="时间范围" value={String(days)} options={RANGES.map((range) => ({ value: String(range), label: `${range} 天` }))} onChange={(next) => setDays(Number(next))} />;
}
