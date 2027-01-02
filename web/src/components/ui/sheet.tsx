import { Drawer } from '@base-ui/react/drawer';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

// Comes up from the bottom of a phone; a swipe down sends it away.
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
	return (
		<Drawer.Root open={open} onOpenChange={(next) => !next && onClose()}>
			<Drawer.Portal>
				<Drawer.Backdrop className="fixed inset-0 z-40 bg-black/30 opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-400 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0 dark:bg-black/60" />
				<Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
					<Drawer.Popup className="max-h-[88svh] w-full max-w-2xl [transform:translateY(var(--drawer-swipe-movement-y))] touch-auto overflow-y-auto overscroll-contain rounded-t-[1.75rem] bg-background pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] outline-none transition-transform duration-400 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)] data-swiping:select-none">
						<div className="sticky top-0 z-10 flex h-14 items-center bg-background px-4" aria-hidden={false}>
							<span className="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-foreground/20" aria-hidden />
							<Drawer.Title className="flex-1 text-[1.0625rem] font-semibold">{title}</Drawer.Title>
							<Drawer.Close aria-label="关闭" className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"><X className="size-4" /></Drawer.Close>
						</div>
						<Drawer.Content className="px-4">{children}</Drawer.Content>
					</Drawer.Popup>
				</Drawer.Viewport>
			</Drawer.Portal>
		</Drawer.Root>
	);
}
