import { ScrollText, SearchX, Settings2 } from 'lucide-react';
import { motion } from 'motion/react';
import { Suspense } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useOutletContext, useParams } from 'react-router';
import { cn } from 'cn';
import { ErrorBoundary } from '@/components/error-boundary';
import { RangePicker } from '@/components/range-picker';
import { SourceLink } from '@/components/source-link';
import { Notice } from '@/components/states';
import { buttonVariants } from '@/components/ui/button';
import type { Guild, Me } from '@/lib/api';
import { useTitle } from '@/lib/title';

const PAGES = [{ path: '', label: '总览' }, { path: '/messages', label: '讯息' }, { path: '/voice', label: '语音' }];
const API_PAGE = { path: '/api', label: 'API' };
const LOG_PAGE = { path: '/log', label: '日志' };
const LOG_SETTINGS = { path: '/log/settings', label: '日志设定' };

export const useGuild = () => useOutletContext<Guild>();

export function Server({ me }: { me: Me }) {
	const { guild: id } = useParams();
	const { pathname, search } = useLocation();
	const guild = me.guilds.find((one) => one.id === id);
	const page = [...PAGES, API_PAGE, LOG_PAGE, LOG_SETTINGS].find(({ path }) => pathname === `/servers/${id}${path}`);
	useTitle(...(guild ? [page?.label ?? '', guild.name] : ['看不到这个服务器']));
	if (!guild) {
		return (
			<main id="content" className="py-16">
				<Notice icon={<SearchX />} title="看不到这个服务器" action={<a href="/" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>选择别的服务器</a>}>
					可能 bot 不在里面，或者你没有这个服务器的「管理服务器」权限。
				</Notice>
			</main>
		);
	}
	const inLog = page === LOG_PAGE || page === LOG_SETTINGS;
	if (!(inLog ? guild.log : guild.stats)) return <Navigate replace to={`/servers/${guild.id}${inLog ? '' : LOG_PAGE.path}`} />;
	const pages = [...(guild.stats ? PAGES : []), ...(guild.log ? [LOG_PAGE] : []), ...(guild.stats && me.apiReady ? [API_PAGE] : [])];
	return (
		<div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<nav aria-label="服务器页面" className="flex">
					{pages.map(({ path, label }) => (
						<NavLink
							key={path}
							end={path !== LOG_PAGE.path}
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
				{PAGES.includes(page!) && <RangePicker />}
				{page === LOG_PAGE && <Link to={`/servers/${guild.id}${LOG_SETTINGS.path}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}><Settings2 />设定</Link>}
				{page === LOG_SETTINGS && <Link to={`/servers/${guild.id}${LOG_PAGE.path}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}><ScrollText />查看记录</Link>}
			</div>
			<motion.main id="content" key={pathname} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }}>
				<ErrorBoundary page={pathname}>
					<Suspense fallback={<div className="min-h-svh" />}><Outlet context={guild} /></Suspense>
				</ErrorBoundary>
			</motion.main>
			<footer className="py-4 text-xs text-muted-foreground">日期与时间以{me.timezone}计算{inLog ? '。' : '；最近一分钟的活动会晚一点出现。'}<SourceLink url={me.sourceUrl} /></footer>
		</div>
	);
}
