import { Check, ChevronsUpDown, LogOut } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { GuildIcon } from '@/components/guild-icon';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
	DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { type Me, signOut } from '@/lib/api';
import { setTheme, type Theme, useTheme } from '@/lib/theme';

function GuildSwitcher({ me }: { me: Me }) {
	const { guild: id } = useParams();
	const { pathname, search } = useLocation();
	const navigate = useNavigate();
	const current = me.guilds.find((guild) => guild.id === id);
	if (!current) return null;
	// Same page and range, other server.
	const open = (next: string) => navigate(pathname.replace(`/servers/${current.id}`, `/servers/${next}`) + search);
	return (
		<>
			<span className="text-muted-foreground/50" aria-hidden>/</span>
			<DropdownMenu>
				<DropdownMenuTrigger render={<Button variant="ghost" className="min-w-0 shrink px-1.5" />}>
					<GuildIcon guild={current} size="sm" />
					<span className="truncate">{current.name}</span>
					<ChevronsUpDown className="text-muted-foreground" />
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
		</>
	);
}

function UserMenu({ user }: { user: NonNullable<Me['user']> }) {
	const theme = useTheme();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="rounded-full" aria-label="帐号与外观" />}>
				<Avatar size="sm">
					<AvatarImage src={user.avatar ?? undefined} alt="" />
					<AvatarFallback>{[...user.name][0]}</AvatarFallback>
				</Avatar>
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

export function Header({ me }: { me: Me }) {
	return (
		<header className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur">
			<div className="mx-auto flex h-13 max-w-6xl items-center gap-2 px-4">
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
