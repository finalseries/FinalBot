import { ChevronRight, ServerOff } from 'lucide-react';
import { Link } from 'react-router';
import { GuildIcon } from '@/components/guild-icon';
import { Notice } from '@/components/states';
import type { Me } from '@/lib/api';
import { useTitle } from '@/lib/title';

// Start the first screen without waiting for an observer callback.
const EAGER_ICONS = 10;

export function Servers({ me }: { me: Me }) {
	useTitle('选择服务器');
	return (
		<main id="content" className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-10">
			<h1 className="text-2xl font-semibold tracking-tight">选择服务器</h1>
			{me.guilds.length
				? (
					<ul className="flex flex-col gap-2">
						{me.guilds.map((guild, index) => (
							<li key={guild.id}>
								<Link to={`/servers/${guild.id}`} className="group flex items-center gap-3 rounded-xl bg-card p-3 ring-1 ring-foreground/10 transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring">
									<GuildIcon guild={guild} size="lg" lazy={index >= EAGER_ICONS} />
									<span className="min-w-0 flex-1 truncate font-medium">{guild.name}</span>
									<ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
								</Link>
							</li>
						))}
					</ul>
				)
				: (
					<Notice icon={<ServerOff />} title="还没有可以看的服务器">
						这里只列出你有「管理服务器」权限、而且开启了统计的服务器。在服务器里用 <code className="rounded bg-muted px-1 py-0.5">/stats-admin on</code> 开启。
					</Notice>
				)}
		</main>
	);
}
