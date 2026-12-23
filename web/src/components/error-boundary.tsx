import { RefreshCw, TriangleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Notice } from '@/components/states';
import { Button } from '@/components/ui/button';
import { reportError } from '@/lib/report';

type Props = { children: ReactNode; page: string };

// Without this, an error while drawing leaves an empty page. Going to another `page` tries again.
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	componentDidCatch(error: unknown) {
		reportError(error);
	}

	componentDidUpdate({ page }: Props) {
		if (this.state.failed && page !== this.props.page) this.setState({ failed: false });
	}

	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<div role="alert" className="flex min-h-80 py-16">
				<Notice icon={<TriangleAlert />} title="这个画面出错了" action={<Button variant="outline" size="sm" onClick={() => window.location.reload()}><RefreshCw />重新载入</Button>}>
					错误已经记录下来。重新载入还是这样的话，请告诉架设这个 bot 的人。
				</Notice>
			</div>
		);
	}
}
