import { SearchX } from 'lucide-react';
import { Link } from 'react-router';
import { Notice } from '@/components/states';
import { buttonVariants } from '@/components/ui/button';
import { useTitle } from '@/lib/title';
import { cn } from 'cn';

export function NotFound() {
	useTitle('找不到页面');
	return (
		<main id="content" className="py-16">
			<Notice icon={<SearchX />} title="找不到这个页面" action={<Link to="/" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>回到服务器列表</Link>}>
				网址可能打错了，或页面已经搬走。
			</Notice>
		</main>
	);
}
