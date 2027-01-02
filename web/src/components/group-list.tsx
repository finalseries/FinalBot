import type { ReactNode } from 'react';
import { cn } from 'cn';

// Rows in one rounded block, as in a system's settings: a small heading above, an explanation below.
export function Group({ title, footer, children, className }: { title?: string; footer?: ReactNode; children: ReactNode; className?: string }) {
	return (
		<section className={className}>
			{title && <h2 className="mb-2 px-4 text-[0.8125rem] font-medium text-muted-foreground">{title}</h2>}
			<div className="overflow-hidden rounded-[1.125rem] bg-card">{children}</div>
			{footer && <div className="mt-2 flex flex-col gap-1 px-4 text-[0.8125rem]/5 text-muted-foreground">{footer}</div>}
		</section>
	);
}

// The line between two rows starts where their text does.
export function Row({ icon, title, note, children, className }: { icon?: ReactNode; title: ReactNode; note?: ReactNode; children?: ReactNode; className?: string }) {
	return (
		<div className={cn('group/row flex items-center gap-3 pl-4', className)}>
			{icon}
			<div className="flex min-h-12 min-w-0 flex-1 items-center gap-3 border-b py-2 pr-4 group-last/row:border-0">
				<div className="min-w-0 flex-1">
					<div className="text-[0.9375rem]">{title}</div>
					{note && <div className="text-[0.8125rem]/5 text-muted-foreground">{note}</div>}
				</div>
				{children}
			</div>
		</div>
	);
}

// A white picture on a coloured tile.
export function IconTile({ color, large = false, children }: { color: string; large?: boolean; children: ReactNode }) {
	return (
		<span
			aria-hidden
			style={{ backgroundColor: color }}
			className={cn('flex shrink-0 items-center justify-center bg-linear-to-b from-white/20 to-transparent text-white', large ? 'size-12 rounded-[0.8125rem] [&_svg]:size-6' : 'size-7.5 rounded-[0.5rem] [&_svg]:size-4.5')}
		>
			{children}
		</span>
	);
}
