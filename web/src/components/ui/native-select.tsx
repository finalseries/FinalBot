import { ChevronDownIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from 'cn';

// The browser's own list: it works with a thumb, a keyboard and a long list of channels alike.
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
	return (
		<div className={cn('relative w-full has-[select:disabled]:opacity-50', className)}>
			<select
				className="h-8 w-full min-w-0 appearance-none truncate rounded-lg border border-input bg-transparent py-1 pr-8 pl-2.5 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed md:text-sm dark:bg-input/30 [&_optgroup]:bg-popover [&_option]:bg-popover [&_option]:text-popover-foreground"
				{...props}
			/>
			<ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
		</div>
	);
}
