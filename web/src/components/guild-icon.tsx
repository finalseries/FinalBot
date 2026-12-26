import { useEffect, useRef, useState } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import type { Guild } from '@/lib/api';

const pending = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;

function watchIcon(element: Element, load: () => void) {
	observer ??= new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) pending.get(entry.target)?.();
			}
		},
		// Preload about three rows in either scroll direction.
		{ rootMargin: '216px 0px' },
	);
	pending.set(element, load);
	observer.observe(element);
	return () => {
		observer?.unobserve(element);
		pending.delete(element);
	};
}

type Props = { guild: Guild; size: 'sm' | 'lg'; lazy?: boolean };

export function GuildIcon({ guild, size, lazy }: Props) {
	const avatar = useRef<HTMLSpanElement>(null);
	const [seen, setSeen] = useState(false);
	// Base UI preloads on mount, before an img with loading="lazy" would exist.
	const defer = lazy && !seen && guild.icon && typeof IntersectionObserver === 'function';
	useEffect(() => {
		if (defer && avatar.current) return watchIcon(avatar.current, () => setSeen(true));
	}, [defer]);

	return (
		<Avatar ref={avatar} size={size} aria-hidden>
			{!defer && <AvatarImage src={guild.icon ?? undefined} alt="" />}
			<AvatarFallback>{[...guild.name][0]}</AvatarFallback>
		</Avatar>
	);
}
