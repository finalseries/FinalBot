import { Check, Copy, KeyRound, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Failed, Notice } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, type ApiKey, useApiKeys, useCreateKey, useRemoveKey } from '@/lib/api';
import { useGuild } from '@/pages/server';

const DOCS = 'https://github.com/finalseries/finalbot/blob/main/docs/api.md';
const PROBLEMS: Record<string, string> = {
	nameTaken: '已经有一把同名的密钥，换个名称。',
	tooMany: '一个服务器最多 5 把密钥，先移除不用的。',
	badName: '名称要 1 到 40 个字。',
	signedOut: '登录过期了，请重新登录。',
	notFound: '你现在没有这个服务器的「管理服务器」权限。',
};
const problemOf = (error: unknown) => (error instanceof ApiError && PROBLEMS[error.code]) || '没有成功，过一会儿再试。';

function CopyButton({ text, label }: { text: string; label: string }) {
	const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
	const copy = async () => {
		const copied = await navigator.clipboard.writeText(text).then(() => true, () => false);
		setState(copied ? 'copied' : 'failed');
		setTimeout(() => setState('idle'), 2000);
	};
	return (
		<Button type="button" variant="outline" size="sm" onClick={copy} aria-label={label}>
			{state === 'copied' ? <Check /> : <Copy />}
			<span aria-live="polite">{{ idle: '复制', copied: '已复制', failed: '请手动选取' }[state]}</span>
		</Button>
	);
}

function Code({ text, label }: { text: string; label: string }) {
	return (
		<div className="flex items-start gap-2 rounded-lg bg-muted p-2 pl-3">
			<code className="min-w-0 flex-1 self-center font-mono text-xs/5 break-all whitespace-pre-wrap">{text}</code>
			<CopyButton text={text} label={label} />
		</div>
	);
}

function KeyRow({ entry, guildId }: { entry: ApiKey; guildId: string }) {
	const [asking, setAsking] = useState(false);
	const remove = useRemoveKey(guildId);
	const made = new Date(entry.createdAt).toLocaleDateString('zh-Hans', { year: 'numeric', month: 'long', day: 'numeric' });
	return (
		<li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
			<div className="min-w-0 flex-1">
				<p className="truncate font-medium">{entry.name}</p>
				<p className="truncate text-xs text-muted-foreground">{entry.createdBy.name ? `${entry.createdBy.name} 建立于 ${made}` : `建立于 ${made}`}</p>
				{remove.isError && <p role="alert" className="text-xs text-destructive">{problemOf(remove.error)}</p>}
			</div>
			{asking
				? (
					<div className="flex items-center gap-2">
						<span className="text-xs text-muted-foreground">用它的程式会马上读不到资料</span>
						<Button variant="destructive" size="sm" autoFocus disabled={remove.isPending} onClick={() => remove.mutate(entry.name)}>移除</Button>
						<Button variant="ghost" size="sm" onClick={() => setAsking(false)}>取消</Button>
					</div>
				)
				: <Button variant="ghost" size="icon" aria-label={`移除 ${entry.name}`} onClick={() => setAsking(true)}><Trash2 /></Button>}
		</li>
	);
}

export function Keys() {
	const { id } = useGuild();
	const [name, setName] = useState('');
	const keys = useApiKeys(id);
	const create = useCreateKey(id);
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (name.trim()) create.mutate(name, { onSuccess: () => setName('') });
	};
	const example = `curl -H "Authorization: Bearer <密钥>" \\\n  "${window.location.origin}/api/v1/guilds/${id}/overview?days=30"`;
	return (
		<div className="grid items-start gap-4 lg:grid-cols-2">
			<Card>
				<CardHeader>
					<CardTitle className="font-semibold"><h2>API 密钥</h2></CardTitle>
					<CardDescription>让你的网站或程式读取这个服务器的统计。只能读，不能改。</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-4">
					<form onSubmit={submit} className="flex flex-col gap-1.5">
						<label htmlFor="key-name" className="text-xs text-muted-foreground">名称，例如用在哪里</label>
						<div className="flex gap-2">
							<Input id="key-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={40} placeholder="我的网站" autoComplete="off" />
							<Button type="submit" disabled={!name.trim() || create.isPending}>建立密钥</Button>
						</div>
						{create.isError && <p role="alert" className="text-xs text-destructive">{problemOf(create.error)}</p>}
					</form>
					{create.data && (
						<div role="status" className="flex flex-col gap-2 rounded-lg p-3 ring-1 ring-foreground/15">
							<p className="text-sm font-medium">密钥已建立，只显示这一次</p>
							<Code text={create.data.key} label="复制密钥" />
							<div className="flex items-center justify-between gap-3">
								<p className="text-xs text-muted-foreground">存在你的服务器端，不要放进网页程式或公开的地方。</p>
								<Button variant="secondary" size="sm" onClick={create.reset}>我存好了</Button>
							</div>
						</div>
					)}
					{keys.data === undefined && (keys.isError ? <Failed onRetry={keys.refetch} /> : <Skeleton className="h-14" />)}
					{keys.data?.length === 0 && !create.data && <Notice icon={<KeyRound />} title="还没有密钥" />}
					{Boolean(keys.data?.length) && <ul className="divide-y">{keys.data!.map((entry) => <KeyRow key={entry.name} entry={entry} guildId={id} />)}</ul>}
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle className="font-semibold"><h2>怎么用</h2></CardTitle>
					<CardDescription>每个请求都带上密钥，每分钟最多 120 次。</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-4">
					<Code text={example} label="复制例子" />
					<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
						{[['/overview', '讯息、语音、活跃人数，和每天的数字'], ['/heatmap', '一周里每个小时的活跃程度'], ['/top/message_users', '排行，另有频道、语音和游戏'], ['/settings', '用指令做的设定']].map(([path, what]) => (
							<div key={path} className="contents">
								<dt><code className="font-mono text-xs">{path}</code></dt>
								<dd className="text-muted-foreground">{what}</dd>
							</div>
						))}
					</dl>
					<p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
						<a href={DOCS} target="_blank" rel="noreferrer" className="underline underline-offset-4">完整说明</a>
						<a href="/api/v1/openapi.json" target="_blank" rel="noreferrer" className="underline underline-offset-4">OpenAPI 档</a>
					</p>
				</CardContent>
			</Card>
		</div>
	);
}
