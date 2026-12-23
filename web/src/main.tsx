import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Header } from '@/components/header';
import { Failed } from '@/components/states';
import { queryClient, useMe } from '@/lib/api';
import { startTheme } from '@/lib/theme';
import { Activity } from '@/pages/activity';
import { Overview } from '@/pages/overview';
import { Server } from '@/pages/server';
import { Servers } from '@/pages/servers';
import { SignIn } from '@/pages/sign-in';
import '@/index.css';

function App() {
	const { data: me, isError, refetch } = useMe();
	// Nothing to show yet; a spinner for a fraction of a second would only flicker.
	if (!me) return isError ? <main className="flex min-h-svh"><Failed onRetry={refetch} /></main> : null;
	if (!me.user) return <SignIn ready={me.loginReady} sourceUrl={me.sourceUrl} />;
	return (
		<Routes>
			<Route path="/" element={<><Header me={me} /><Servers me={me} /></>} />
			<Route path="/servers/:guild" element={<><Header me={me} /><Server me={me} /></>}>
				<Route index element={<Overview />} />
				<Route path="messages" element={<Activity key="messages" metric="messages" />} />
				<Route path="voice" element={<Activity key="voice" metric="voice" />} />
			</Route>
			<Route path="*" element={<Navigate to="/" replace />} />
		</Routes>
	);
}

startTheme();
createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<QueryClientProvider client={queryClient}>
			<MotionConfig reducedMotion="user">
				<BrowserRouter>
					<App />
				</BrowserRouter>
			</MotionConfig>
		</QueryClientProvider>
	</StrictMode>,
);
