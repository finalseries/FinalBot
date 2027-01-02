import { AlertDialog } from '@base-ui/react/alert-dialog';
import type { ReactNode } from 'react';

// Asks before something that can't be undone.
export function Confirm({ open, title, children, action, onConfirm, onClose }: { open: boolean; title: string; children: ReactNode; action: string; onConfirm: () => void; onClose: () => void }) {
	const button = 'h-11 flex-1 cursor-default rounded-full text-[0.9375rem] font-medium outline-none active:opacity-70 focus-visible:ring-3 focus-visible:ring-ring/50';
	return (
		<AlertDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
			<AlertDialog.Portal>
				<AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/25 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/50" />
				<AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[19rem] -translate-x-1/2 -translate-y-1/2 rounded-[1.75rem] bg-popover p-4 text-popover-foreground shadow-2xl ring-1 ring-border backdrop-blur-2xl backdrop-saturate-150 transition-[scale,opacity] duration-200 outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-110 data-starting-style:opacity-0">
					<div className="px-2 pt-2 pb-5">
						<AlertDialog.Title className="text-[1.0625rem] font-semibold">{title}</AlertDialog.Title>
						<AlertDialog.Description className="mt-1.5 text-sm text-muted-foreground">{children}</AlertDialog.Description>
					</div>
					<div className="flex gap-2">
						<AlertDialog.Close className={`${button} bg-muted`}>取消</AlertDialog.Close>
						<button type="button" onClick={onConfirm} className={`${button} bg-destructive text-white dark:text-black`}>{action}</button>
					</div>
				</AlertDialog.Popup>
			</AlertDialog.Portal>
		</AlertDialog.Root>
	);
}
