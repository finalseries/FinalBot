import type { TopKind } from '@/lib/api';
import { formatCount, formatDuration, formatShort } from '@/lib/format';

// The two things that are measured. Each has its own unit, colour and page, and never shares an axis.
export const METRICS = {
	messages: {
		label: '讯息',
		field: 'messages',
		color: 'var(--messages)',
		format: (value: number) => `${formatCount(value)} 则`,
		// Along the axis: only the number, the title already names the unit.
		axis: formatShort,
		scale: 1,
		unit: '则',
		users: 'message_users',
		channels: 'message_channels',
	},
	voice: {
		label: '语音',
		field: 'voiceSeconds',
		color: 'var(--voice)',
		format: formatDuration,
		axis: formatShort,
		scale: 1 / 3600,
		unit: '小时',
		users: 'voice_users',
		channels: 'voice_channels',
	},
} as const satisfies Record<string, {
	label: string; field: 'messages' | 'voiceSeconds'; color: string; format: (value: number) => string;
	axis: (value: number) => string; scale: number; unit: string; users: TopKind; channels: TopKind;
}>;

export type Metric = keyof typeof METRICS;
