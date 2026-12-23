import type { ReactNode } from 'react';
import { cn } from 'cn';
import { Failed, Nothing } from '@/components/states';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

interface Query<T> {
	data: T | undefined;
	isError: boolean;
	isPlaceholderData: boolean;
	refetch: () => unknown;
}

// A titled card around one query: loading, failed, nothing there, or the content.
export function Panel<T>({ title, description, action, query, isEmpty, height, className, children }: {
	title: string;
	description?: string;
	action?: ReactNode;
	query: Query<T>;
	isEmpty: (data: T) => boolean;
	// Kept while loading, so the page doesn't jump.
	height: string;
	className?: string;
	children: (data: T) => ReactNode;
}) {
	const { data, isError, isPlaceholderData, refetch } = query;
	let content: ReactNode = <Skeleton className="size-full" />;
	if (data !== undefined) content = isEmpty(data) ? <Nothing /> : children(data);
	else if (isError) content = <Failed onRetry={refetch} />;
	return (
		<Card className={className}>
			<CardHeader>
				<CardTitle className="font-semibold"><h2>{title}</h2></CardTitle>
				{description && <CardDescription>{description}</CardDescription>}
				{action && <CardAction>{action}</CardAction>}
			</CardHeader>
			<CardContent aria-busy={data === undefined || isPlaceholderData} className={cn('flex flex-col transition-opacity', height, isPlaceholderData && 'opacity-50')}>
				{content}
			</CardContent>
		</Card>
	);
}
