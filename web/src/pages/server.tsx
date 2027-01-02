import { AudioLines, ChartColumn, ChevronLeft, KeyRound, type LucideIcon, MessageCircle, ScrollText, SearchX, Settings2 } from 'lucide-react';
import { motion } from 'motion/react';
import { Suspense } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useOutletContext, useParams } from 'react-router';
import { cn } from 'cn';
import { ErrorBoundary } from '@/components/error-boundary';
import { GuildSwitcher, UserMenu } from '@/components/header';
import { RangePicker } from '@/components/range-picker';
import { SourceLink } from '@/components/source-link';
import { Notice } from '@/components/states';
import { buttonVariants } from '@/components/ui/button';
import type { Guild, Me } from '@/lib/api';
import { useTitle } from '@/lib/title';

interface Page {
	path: string;
	label: string;
	icon: LucideIcon;
}

const PAGES: Page[] = [{ path: '', label: '总览', icon: ChartColumn }, { path: '/messages', label: '讯息', icon: MessageCircle }, { path: '/voice', label: '语音', icon: AudioLines }];
const API_PAGE: Page = { path: '/api', label: 'API', icon: KeyRound };
const LOG_PAGE: Page = { path: '/log', label: '日志', icon: ScrollText };
const LOG_SETTINGS: Page = { path: '/log/settings', label: '日志设定', icon: Settings2 };

export const useGuild = () => useOutletContext<Guild>();

// The statistics share a range; nothing else in the address means anything on another page.
function usePageLinks(guildId: string) {
	const { search } = useLocation();
	const days = new URLSearchParams(search).get('days');
	return ({ path }: Page) => ({ pathname: `/servers/${guildId}${path}`, search: days && PAGES.some((page) => page.path === path) ? `?days=${days}` : '' });
}

function Sidebar({ me, guild, pages }: { me: Me; guild: Guild; pages: Page[] }) {
	const to = usePageLinks(guild.id);
	return (
		<aside className="sticky top-0 flex h-svh flex-col gap-4 border-r bg-bar p-3 max-lg:hidden">
			<Link to="/" className="flex items-center gap-2.5 rounded-xl px-2 pt-2 text-[0.9375rem] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50" aria-label="FinalBot，回到服务器列表">
				<img src="/icon.svg" alt="" className="size-7" />FinalBot
			</Link>
			<GuildSwitcher me={me} wide />
			<nav aria-label="服务器页面" className="flex flex-col gap-0.5">
				{pages.map((page) => (
					<NavLink
						key={page.path}
						end={page !== LOG_PAGE}
						to={to(page)}
						className={({ isActive }) => cn('relative flex h-10 items-center gap-3 rounded-xl px-3 text-[0.9375rem] outline-none focus-visible:ring-3 focus-visible:ring-ring/50', isActive ? 'font-medium' : 'hover:bg-muted/60')}
					>
						{({ isActive }) => (
							<>
								{isActive && <motion.span layoutId="page" className="absolute inset-0 rounded-xl bg-muted" transition={{ type: 'spring', bounce: 0.1, duration: 0.35 }} />}
								<page.icon className="relative size-5 text-tint" aria-hidden />
								<span className="relative">{page.label}</span>
							</>
						)}
					</NavLink>
				))}
			</nav>
			<div className="mt-auto">{me.user && <UserMenu user={me.user} wide />}</div>
		</aside>
	);
}

function TabBar({ guild, pages }: { guild: Guild; pages: Page[] }) {
	const to = usePageLinks(guild.id);
	return (
		<nav aria-label="服务器页面" className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t bg-bar pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-xl backdrop-saturate-150 lg:hidden">
			{pages.map((page) => (
				<NavLink
					key={page.path}
					end={page !== LOG_PAGE}
					to={to(page)}
					className={({ isActive }) => cn('flex h-13 min-w-14 flex-col items-center justify-center gap-0.5 rounded-lg text-[0.6875rem] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50', isActive ? 'text-tint' : 'text-muted-foreground')}
				>
					<page.icon className="size-5.5" aria-hidden />
					{page.label}
				</NavLink>
			))}
		</nav>
	);
}

export function Server({ me }: { me: Me }) {
	const { guild: id } = useParams();
	// The router takes an address with a slash at the end too.
	const pathname = useLocation().pathname.replace(/\/+$/, '');
	const guild = me.guilds.find((one) => one.id === id);
	const page = [...PAGES, API_PAGE, LOG_PAGE, LOG_SETTINGS].find(({ path }) => pathname === `/servers/${id}${path}`);
	useTitle(...(guild ? [page?.label ?? '', guild.name] : ['看不到这个服务器']));
	if (!guild) {
		return (
			<main id="content" className="py-16">
				<Notice icon={<SearchX />} title="看不到这个服务器" action={<a href="/" className={cn(buttonVariants({ variant: 'outline' }))}>选择别的服务器</a>}>
					可能 bot 不在里面，或者你没有这个服务器的「管理服务器」权限。
				</Notice>
			</main>
		);
	}
	const inLog = page === LOG_PAGE || page === LOG_SETTINGS;
	if (!(inLog ? guild.log : guild.stats)) return <Navigate replace to={`/servers/${guild.id}${inLog ? '' : LOG_PAGE.path}`} />;
	const pages = [...(guild.stats ? PAGES : []), ...(guild.log ? [LOG_PAGE] : []), ...(guild.stats && me.apiReady ? [API_PAGE] : [])];
	return (
		<div className="lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
			<Sidebar me={me} guild={guild} pages={pages} />
			<div className={cn('mx-auto flex w-full flex-col gap-5 px-4 pt-5 pb-24 lg:px-8 lg:pt-8 lg:pb-6', page === LOG_SETTINGS ? 'max-w-2xl' : 'max-w-6xl')}>
				<div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
					<div>
						{page === LOG_SETTINGS && <Link to={`/servers/${guild.id}${LOG_PAGE.path}`} className="-ml-1.5 mb-1 flex w-fit items-center rounded-md text-[0.9375rem] text-tint outline-none focus-visible:ring-3 focus-visible:ring-ring/50"><ChevronLeft className="size-5" aria-hidden />日志</Link>}
						<h1 className="text-[2rem]/10 font-bold tracking-tight">{page?.label}</h1>
					</div>
					{page && PAGES.includes(page) && <RangePicker />}
					{page === LOG_PAGE && <Link to={`/servers/${guild.id}${LOG_SETTINGS.path}`} className={cn(buttonVariants({ variant: 'outline' }))}><Settings2 />设定</Link>}
				</div>
				<motion.main id="content" key={pathname} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, ease: 'easeOut' }}>
					<ErrorBoundary page={pathname}>
						<Suspense fallback={<div className="min-h-svh" />}><Outlet context={guild} /></Suspense>
					</ErrorBoundary>
				</motion.main>
				<footer className="px-1 py-2 text-xs text-muted-foreground">日期与时间以{me.timezone}计算{inLog ? '。' : '；最近一分钟的活动会晚一点出现。'}<SourceLink url={me.sourceUrl} /></footer>
			</div>
			<TabBar guild={guild} pages={pages} />
		</div>
	);
}
