import { LogIn } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router';
import { SourceLink } from '@/components/source-link';
import { buttonVariants } from '@/components/ui/button';
import { useTitle } from '@/lib/title';

const PROBLEMS: Record<string, string> = {
	expired: '这次登录过期了，请再登录一次。',
	cancelled: '登录已取消。',
	failed: 'Discord 没有完成登录，过一会儿再试。',
};

export function SignIn({ ready, sourceUrl }: { ready: boolean; sourceUrl: string }) {
	useTitle('登录');
	const { pathname, search } = useLocation();
	const [params] = useSearchParams();
	const problem = PROBLEMS[params.get('login') ?? ''];
	const next = pathname === '/' ? '/' : pathname + search;
	return (
		<main id="content" className="mx-auto flex min-h-svh max-w-md flex-col items-center justify-center gap-7 px-6 py-16 text-center">
			<img src="/icon.svg" alt="" className="size-20" />
			<div className="flex flex-col gap-2">
				<h1 className="text-[2.125rem]/11 font-bold tracking-tight">FinalBot 服务器统计</h1>
				<p className="text-[1.0625rem]/7 text-balance text-muted-foreground">看看你管理的服务器里，大家什么时候在聊天、谁最活跃、哪个频道最热闹。</p>
			</div>
			{problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
			{ready
				? <a href={`/auth/login?next=${encodeURIComponent(next)}`} className={buttonVariants({ size: 'lg' })}><LogIn />用 Discord 登录</a>
				: <p className="text-sm text-muted-foreground">登录还没有设置好，请晚点再来。</p>}
			<p className="text-xs/5 text-muted-foreground">只会读取你的名字、头像和服务器列表，用来确认你管理哪些服务器。<SourceLink url={sourceUrl} /></p>
		</main>
	);
}
