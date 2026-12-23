import { ChartNoAxesColumn, RefreshCw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';

export function Notice({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
	return (
		<Empty>
			<EmptyHeader>
				<EmptyMedia variant="icon">{icon}</EmptyMedia>
				<EmptyTitle>{title}</EmptyTitle>
				{children && <EmptyDescription>{children}</EmptyDescription>}
			</EmptyHeader>
			{action && <EmptyContent>{action}</EmptyContent>}
		</Empty>
	);
}

export function Failed({ onRetry }: { onRetry: () => void }) {
	return (
		<Notice icon={<TriangleAlert />} title="暂时读不到资料" action={<Button variant="outline" size="sm" onClick={onRetry}><RefreshCw />再试一次</Button>}>
			可能是 Discord 或资料库正在忙，过一会儿再试。
		</Notice>
	);
}

export function Nothing() {
	return <Notice icon={<ChartNoAxesColumn />} title="这段时间没有记录" />;
}
