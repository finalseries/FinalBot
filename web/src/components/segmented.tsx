import { motion } from 'motion/react';
import { useId } from 'react';
import { cn } from 'cn';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

// A few choices side by side, one of them chosen.
export function Segmented<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; className?: string }) {
	const thumb = useId();
	return (
		<ToggleGroup
			spacing={0}
			aria-label={label}
			value={[value]}
			// Pressing the chosen one again would leave none chosen.
			onValueChange={([next]) => next && onChange(next as T)}
			className={cn('rounded-[0.625rem] bg-muted p-0.5', className)}
		>
			{options.map((option) => (
				<ToggleGroupItem key={option.value} value={option.value} className="relative h-8 min-w-0 flex-1 rounded-lg! bg-transparent! px-3! font-medium">
					{option.value === value && <motion.span layoutId={thumb} className="absolute inset-0 rounded-lg bg-segment shadow-sm shadow-black/10" transition={{ type: 'spring', bounce: 0.15, duration: 0.35 }} />}
					<span className="relative">{option.label}</span>
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}
