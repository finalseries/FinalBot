import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { lazy, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router';
import { ErrorBoundary } from '@/components/error-boundary';
import { Header } from '@/components/header';
import { Failed } from '@/components/states';
import { queryClient, useMe } from '@/lib/api';
import { startReporting } from '@/lib/report';
import { startTheme } from '@/lib/theme';
import { NotFound } from '@/pages/not-found';
import { Server } from '@/pages/server';
import { Servers } from '@/pages/servers';
import { SignIn } from '@/pages/sign-in';
import '@/index.css';

// Loaded when first opened: the charts are most of the code, and signing in doesn't need them.
const Activity = lazy(() => import('@/pages/activity').then((page) => ({ default: page.Activity })));
const Keys = lazy(() => import('@/pages/keys').then((page) => ({ default: page.Keys })));
const Log = lazy(() => import('@/pages/log').then((page) => ({ default: page.Log })));
const LogSettings = lazy(() => import('@/pages/log-settings').then((page) => ({ default: page.LogSettings })));
const Overview = lazy(() => import('@/pages/overview').then((page) => ({ default: page.Overview })));

function App() {
	const { data: me, isError, refetch } = useMe();
	// Nothing to show yet; a spinner for a fraction of a second would only flicker.
	if (!me) return isError ? <main className="flex min-h-svh"><Failed onRetry={refetch} /></main> : null;
	if (!me.user) return <SignIn ready={me.loginReady} sourceUrl={me.sourceUrl} />;
	return (
		<Routes>
			<Route path="/" element={<><Header me={me} /><Servers me={me} /></>} />
			<Route path="/servers/:guild" element={<><Header me={me} inServer /><Server me={me} /></>}>
				<Route index element={<Overview />} />
				<Route path="messages" element={<Activity key="messages" metric="messages" />} />
				{me.apiReady && <Route path="api" element={<Keys />} />}
				<Route path="voice" element={<Activity key="voice" metric="voice" />} />
				<Route path="log" element={<Log />} />
				<Route path="log/settings" element={<LogSettings />} />
			</Route>
			<Route path="*" element={<><Header me={me} /><NotFound /></>} />
		</Routes>
	);
}

function Page() {
	const { pathname } = useLocation();
	return (
		<ErrorBoundary page={pathname}>
			<a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-30 focus:rounded-lg focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:ring-3 focus:ring-ring">跳到内容</a>
			<App />
		</ErrorBoundary>
	);
}

startReporting();
startTheme();
createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<QueryClientProvider client={queryClient}>
			<MotionConfig reducedMotion="user">
				<BrowserRouter>
					<Page />
				</BrowserRouter>
			</MotionConfig>
		</QueryClientProvider>
	</StrictMode>,
);
