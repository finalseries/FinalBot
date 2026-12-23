import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import type { Guild } from '@/lib/api';

export function GuildIcon({ guild, size }: { guild: Guild; size: 'sm' | 'lg' }) {
	return (
		<Avatar size={size} aria-hidden>
			<AvatarImage src={guild.icon ?? undefined} alt="" />
			<AvatarFallback>{[...guild.name][0]}</AvatarFallback>
		</Avatar>
	);
}
