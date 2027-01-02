import { Ban, Hash, type LucideIcon, MessageCircleOff, MessageCirclePlus, PencilLine, Pin, Server, Settings2, ShieldAlert, Tag, UserMinus, UserPlus, UserRound, Volume2, VolumeOff } from 'lucide-react';
import type { LogCategory, LogEntry } from '@/lib/api';

export const CATEGORIES: Record<LogCategory, { name: string; about: string; icon: LucideIcon; color: string }> = {
	messages: { name: '讯息', about: '删除、编辑、批量删除、置顶', icon: MessageCirclePlus, color: '#34c759' },
	members: { name: '成员', about: '加入、离开、改名、昵称和身分组变更', icon: UserRound, color: '#0a84ff' },
	moderation: { name: '管理', about: '踢出、封禁、禁言、移动语音、AutoMod', icon: ShieldAlert, color: '#ff3b30' },
	voice: { name: '语音', about: '进入、离开、切换语音频道', icon: Volume2, color: '#ff9500' },
	server: { name: '服务器', about: '频道、身分组、权限、邀请、表情等变更', icon: Server, color: '#5856d6' },
};

// By the title of the card (services/serverLog/); the first that fits.
const ICONS: [RegExp, LucideIcon][] = [
	[/删除讯息/, MessageCircleOff], [/编辑/, PencilLine], [/置顶/, Pin],
	[/加入/, UserPlus], [/离开语音/, VolumeOff], [/成员离开|踢出|清除不活跃/, UserMinus], [/封禁|禁言/, Ban],
	[/设定/, Settings2], [/身分组/, Tag], [/^(建立|删除)?频道/, Hash],
];
const iconOf = ({ title, category }: LogEntry) => ICONS.find(([pattern]) => pattern.test(title))?.[1] ?? CATEGORIES[category].icon;

// Discord's colours of the cards (COLORS in services/serverLog/text.ts), as the system has them.
const COLORS: Record<string, string> = { '57f287': '#34c759', fee75c: '#ff9500', ed4245: '#ff3b30' };
const colorOf = ({ color }: LogEntry) => COLORS[color.toString(16)] ?? '#0a84ff';

export const lookOf = (entry: LogEntry) => ({ Icon: iconOf(entry), color: colorOf(entry) });
