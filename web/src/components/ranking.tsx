import { Gamepad2, Hash, Search, Volume2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import type { TopKind, TopRow } from '@/lib/api';

const ICONS = { message_channels: Hash, voice_channels: Volume2, activities: Gamepad2 };

function rowName(kind: TopKind, row: TopRow) {
	if (row.name) return row.name;
	if (kind.endsWith('users')) return '未知成员';
	return row.public === false ? '不公开的频道' : '已删除的频道';
}

function RowIcon({ kind, row, name }: { kind: TopKind; row: TopRow; name: string }) {
	if (kind === 'message_users' || kind === 'voice_users') {
		return (
			<Avatar size="sm" aria-hidden>
				<AvatarImage src={row.avatarUrl ?? undefined} alt="" />
				<AvatarFallback>{[...name][0]}</AvatarFallback>
			</Avatar>
		);
	}
	const Icon = ICONS[kind];
	return <Icon className="mx-1 size-4 text-muted-foreground" aria-hidden />;
}

export function Ranking({ kind, rows, format, color, searchable = false }: {
	kind: TopKind;
	rows: TopRow[];
	format: (value: number) => string;
	color: string;
	searchable?: boolean;
}) {
	const [search, setSearch] = useState('');
	const wanted = search.trim().toLowerCase();
	const highest = rows[0].value;
	// Places are given before searching: number 7 stays number 7.
	const found = rows.map((row, index) => ({ row, place: index + 1, name: rowName(kind, row) })).filter(({ name }) => name.toLowerCase().includes(wanted));
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			{searchable && (
				<div className="relative">
					<Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
					<Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="找名字" aria-label="找名字" className="pl-8" />
				</div>
			)}
			<ol className="-mr-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-2">
				{found.map(({ row, place, name }) => (
					<li key={row.id ?? row.name} className="grid grid-cols-[1.5rem_1.5rem_minmax(0,1fr)] items-center gap-2">
						<span className="text-right text-xs text-muted-foreground tabular-nums">{place}</span>
						<RowIcon kind={kind} row={row} name={name} />
						<div className="flex min-w-0 flex-col gap-1">
							<div className="flex items-baseline justify-between gap-3">
								<span className={row.name ? 'truncate' : 'truncate text-muted-foreground'} title={name}>{name}</span>
								<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{format(row.value)}</span>
							</div>
							<div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
								<motion.div
									className="h-full origin-left rounded-full"
									style={{ backgroundColor: color, width: `${Math.max(1, (row.value / highest) * 100)}%` }}
									initial={{ scaleX: 0 }}
									animate={{ scaleX: 1 }}
									transition={{ duration: 0.4, delay: Math.min(place, 10) * 0.02, ease: 'easeOut' }}
								/>
							</div>
						</div>
					</li>
				))}
				{!found.length && <li className="py-6 text-center text-muted-foreground">没有叫「{search.trim()}」的</li>}
			</ol>
		</div>
	);
}
