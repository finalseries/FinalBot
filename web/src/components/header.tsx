import { Check, ChevronsUpDown, LogOut } from 'lucide-react';
import { cn } from 'cn';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { GuildIcon } from '@/components/guild-icon';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
	DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { type Me, signOut } from '@/lib/api';
import { setTheme, type Theme, useTheme } from '@/lib/theme';

export function GuildSwitcher({ me, wide = false }: { me: Me; wide?: boolean }) {
	const { guild: id } = useParams();
	const { pathname, search } = useLocation();
	const navigate = useNavigate();
	const current = me.guilds.find((guild) => guild.id === id);
	if (!current) return null;
	// Same page and range, other server.
	const open = (next: string) => navigate(pathname.replace(`/servers/${current.id}`, `/servers/${next}`) + search);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger render={<Button variant="ghost" className={cn('min-w-0 shrink px-2', wide && 'h-11 w-full justify-start rounded-xl')} />}>
				<GuildIcon guild={current} size="sm" />
				<span className="truncate font-semibold">{current.name}</span>
				<ChevronsUpDown className={cn('size-3.5! text-muted-foreground', wide && 'ml-auto')} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-64">
				<DropdownMenuGroup>
					<DropdownMenuLabel>切换服务器</DropdownMenuLabel>
					{me.guilds.map((guild) => (
						<DropdownMenuItem key={guild.id} onClick={() => open(guild.id)}>
							<GuildIcon guild={guild} size="sm" />
							<span className="truncate">{guild.name}</span>
							{guild.id === current.id && <Check className="ml-auto" aria-label="目前的服务器" />}
						</DropdownMenuItem>
					))}
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function UserMenu({ user, wide = false }: { user: NonNullable<Me['user']>; wide?: boolean }) {
	const theme = useTheme();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger render={wide ? <Button variant="ghost" className="h-11 w-full justify-start rounded-xl px-2" /> : <Button variant="ghost" size="icon" aria-label="帐号与外观" />}>
				<Avatar size="sm">
					<AvatarImage src={user.avatar ?? undefined} alt="" />
					<AvatarFallback>{[...user.name][0]}</AvatarFallback>
				</Avatar>
				{wide && <><span className="truncate">{user.name}</span><span className="sr-only">：帐号与外观</span></>}
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				<DropdownMenuGroup>
					<DropdownMenuLabel className="truncate">{user.name}</DropdownMenuLabel>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuRadioGroup value={theme} onValueChange={(next: Theme) => setTheme(next)}>
					<DropdownMenuLabel>外观</DropdownMenuLabel>
					<DropdownMenuRadioItem value="system">跟随系统</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="light">浅色</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="dark">深色</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>
				<DropdownMenuSeparator />
				<DropdownMenuItem onClick={signOut}><LogOut />登出</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

// inServer: on a wide screen the sidebar has all of this.
export function Header({ me, inServer = false }: { me: Me; inServer?: boolean }) {
	return (
		<header className={cn('sticky top-0 z-20 border-b bg-bar backdrop-blur-xl backdrop-saturate-150', inServer && 'lg:hidden')}>
			<div className="mx-auto flex h-13 max-w-6xl items-center gap-1 px-4">
				<Link to="/" className="flex shrink-0 items-center gap-2 rounded-md font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50" aria-label="FinalBot，回到服务器列表">
					<img src="/icon.svg" alt="" className="size-6" />
					<span className="max-sm:hidden">FinalBot</span>
				</Link>
				<GuildSwitcher me={me} />
				<div className="ml-auto">{me.user && <UserMenu user={me.user} />}</div>
			</div>
		</header>
	);
}
