import { Select as SelectPrimitive } from '@base-ui/react/select';
import { Check, ChevronsUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from 'cn';

export interface Option<T> {
	value: T;
	label: ReactNode;
	// Below the label, e.g. why it can't be chosen.
	note?: ReactNode;
	disabled?: boolean;
}

// A pop-up button and its menu, with a tick at the current choice. plain: only text, for the end of a row.
export function Select<T extends string | number>({ id, label, value, shown, groups, onChange, disabled, plain = false, align = 'end', className }: {
	id?: string;
	// What it chooses, for who can't see the row it is in.
	label: string;
	value: T | null;
	// The current choice in words.
	shown: ReactNode;
	groups: { name?: string | null; options: Option<T>[] }[];
	onChange: (value: T) => void;
	disabled?: boolean;
	plain?: boolean;
	align?: 'start' | 'end';
	className?: string;
}) {
	return (
		<SelectPrimitive.Root value={value} onValueChange={(next) => next !== null && onChange(next)} disabled={disabled} modal={false}>
			<SelectPrimitive.Trigger
				id={id}
				aria-label={label}
				className={cn(
					'flex h-9 min-w-0 cursor-default items-center gap-1.5 rounded-[0.625rem] text-sm outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:opacity-50',
					plain ? '-mr-2 px-2 text-muted-foreground hover:bg-muted data-popup-open:bg-muted' : 'bg-muted px-3 hover:bg-accent',
					className,
				)}
			>
				<span className="truncate">{shown}</span>
				<ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
			</SelectPrimitive.Trigger>
			<SelectPrimitive.Portal>
				<SelectPrimitive.Positioner side="bottom" align={align} sideOffset={6} collisionPadding={12} alignItemWithTrigger={false} className="isolate z-50 outline-none">
					<SelectPrimitive.Popup className="max-h-[min(24rem,var(--available-height))] max-w-[min(22rem,calc(100vw-1.5rem))] min-w-48 origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-[0.875rem] bg-popover p-1.5 text-sm text-popover-foreground shadow-xl ring-1 shadow-black/15 ring-border backdrop-blur-2xl backdrop-saturate-150 outline-none transition-[scale,opacity] duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
						{groups.map(({ name, options }, i) => (
							<SelectPrimitive.Group key={i} className={cn(i > 0 && 'mt-1 border-t pt-1')}>
								{name && <SelectPrimitive.GroupLabel className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">{name}</SelectPrimitive.GroupLabel>}
								{options.map((option) => (
									<SelectPrimitive.Item key={option.value} value={option.value} disabled={option.disabled} className="flex cursor-default items-start gap-2 rounded-lg px-2 py-1.5 outline-none select-none data-highlighted:bg-primary data-highlighted:text-primary-foreground data-disabled:text-muted-foreground [&[data-highlighted]_*]:text-primary-foreground">
										<span className="mt-0.5 size-4 shrink-0"><SelectPrimitive.ItemIndicator><Check className="size-4" /></SelectPrimitive.ItemIndicator></span>
										<span className="min-w-0">
											<SelectPrimitive.ItemText className="block break-words">{option.label}</SelectPrimitive.ItemText>
											{option.note && <span className="block text-xs text-muted-foreground">{option.note}</span>}
										</span>
									</SelectPrimitive.Item>
								))}
							</SelectPrimitive.Group>
						))}
					</SelectPrimitive.Popup>
				</SelectPrimitive.Positioner>
			</SelectPrimitive.Portal>
		</SelectPrimitive.Root>
	);
}
