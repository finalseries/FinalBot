import { ChevronRight, ServerOff } from 'lucide-react';
import { Link } from 'react-router';
import { GuildIcon } from '@/components/guild-icon';
import { Notice } from '@/components/states';
import type { Me } from '@/lib/api';
import { useTitle } from '@/lib/title';

export function Servers({ me }: { me: Me }) {
	useTitle('选择服务器');
	return (
		<main id="content" className="mx-auto flex max-w-xl flex-col gap-5 px-4 py-10 sm:py-16">
			<h1 className="text-[2rem]/10 font-bold tracking-tight">选择服务器</h1>
			{me.guilds.length
				? (
					<ul className="overflow-hidden rounded-[1.125rem] bg-card">
						{me.guilds.map((guild) => (
							<li key={guild.id} className="group/row">
								<Link to={`/servers/${guild.id}`} className="flex items-center gap-3 pl-4 transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted active:bg-muted">
									<GuildIcon guild={guild} size="lg" />
									<span className="flex min-h-16 min-w-0 flex-1 items-center gap-3 border-b pr-4 group-last/row:border-0">
										<span className="min-w-0 flex-1">
											<span className="block truncate text-[1.0625rem]">{guild.name}</span>
											{!guild.stats && <span className="block text-[0.8125rem] text-muted-foreground">统计没有开启，用 /stats-admin on 开启</span>}
										</span>
										<ChevronRight className="size-4.5 shrink-0 text-muted-foreground/60" aria-hidden />
									</span>
								</Link>
							</li>
						))}
					</ul>
				)
				: (
					<Notice icon={<ServerOff />} title="还没有可以看的服务器">
						这里只列出你有「管理服务器」权限、而且 bot 也在里面的服务器。
					</Notice>
				)}
		</main>
	);
}
