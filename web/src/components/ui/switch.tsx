import { Switch as SwitchPrimitive } from '@base-ui/react/switch';

export function Switch(props: Omit<SwitchPrimitive.Root.Props, 'className'>) {
	return (
		<SwitchPrimitive.Root
			className="flex h-[1.6875rem] w-[2.875rem] shrink-0 cursor-default items-center rounded-full bg-[rgb(120_120_128/0.32)] p-0.5 transition-colors duration-200 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-[#34c759] data-disabled:opacity-50"
			{...props}
		>
			<SwitchPrimitive.Thumb className="size-[1.4375rem] rounded-full bg-white shadow-md transition-transform duration-200 data-checked:translate-x-[1.1875rem]" />
		</SwitchPrimitive.Root>
	);
}
