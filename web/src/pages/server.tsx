import { SearchX } from 'lucide-react';
import { motion } from 'motion/react';
import { NavLink, Outlet, useLocation, useOutletContext, useParams } from 'react-router';
import { cn } from 'cn';
import { RangePicker } from '@/components/range-picker';
import { SourceLink } from '@/components/source-link';
import { Notice } from '@/components/states';
import { buttonVariants } from '@/components/ui/button';
import type { Guild, Me } from '@/lib/api';

const PAGES = [{ path: '', label: '总览' }, { path: '/messages', label: '讯息' }, { path: '/voice', label: '语音' }];

export const useGuild = () => useOutletContext<Guild>();

export function Server({ me }: { me: Me }) {
	const { guild: id } = useParams();
	const { pathname, search } = useLocation();
	const guild = me.guilds.find((one) => one.id === id);
	if (!guild) {
		return (
			<main className="py-16">
				<Notice icon={<SearchX />} title="看不到这个服务器" action={<a href="/" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>选择别的服务器</a>}>
					可能还没有开启统计，或者你没有这个服务器的「管理服务器」权限。
				</Notice>
			</main>
		);
	}
	return (
		<div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<nav aria-label="统计页面" className="flex">
					{PAGES.map(({ path, label }) => (
						<NavLink
							key={path}
							end
							to={{ pathname: `/servers/${guild.id}${path}`, search }}
							className={({ isActive }) => cn('relative rounded-lg px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50', isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}
						>
							{({ isActive }) => (
								<>
									{isActive && <motion.span layoutId="page" className="absolute inset-0 rounded-lg bg-foreground/8" transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }} />}
									<span className="relative">{label}</span>
								</>
							)}
						</NavLink>
					))}
				</nav>
				<RangePicker />
			</div>
			<motion.main key={pathname} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }}>
				<Outlet context={guild} />
			</motion.main>
			<footer className="py-4 text-xs text-muted-foreground">日期与时间以{me.timezone}计算；最近一分钟的活动会晚一点出现。<SourceLink url={me.sourceUrl} /></footer>
		</div>
	);
}
