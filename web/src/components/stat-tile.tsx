import { ArrowDown, ArrowUp } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

// Up is not "good" and down is not "bad" here, so the arrow carries the direction and no colour judges it.
export function Change({ now, before, days }: { now: number; before: number; days: number }) {
	if (!before) return <>前 {days} 天没有记录</>;
	const percent = Math.round(((now - before) / before) * 100);
	if (percent === 0) return <>和前 {days} 天一样</>;
	const Arrow = percent > 0 ? ArrowUp : ArrowDown;
	return (
		<span className="inline-flex items-center gap-1">
			<Arrow className="size-3.5" aria-hidden />
			<span className="sr-only">{percent > 0 ? '增加' : '减少'}</span>
			<span>{Math.abs(percent)}%，比前 {days} 天</span>
		</span>
	);
}

export function StatTile({ label, value, className, children }: { label: string; value: string | undefined; className?: string; children?: React.ReactNode }) {
	return (
		<Card size="sm" className={className}>
			<CardContent className="flex flex-col gap-0.5">
				<div className="text-sm text-muted-foreground">{label}</div>
				{value === undefined ? <Skeleton className="my-1 h-7 w-24" /> : <div className="text-[1.75rem]/9 font-semibold tracking-tight">{value}</div>}
				<div className="min-h-5 text-xs/5 text-muted-foreground">{value !== undefined && children}</div>
			</CardContent>
		</Card>
	);
}
