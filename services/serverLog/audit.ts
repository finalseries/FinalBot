import type { Json } from '../types.ts';
const { AuditLogEvent: Event, PermissionsBitField, escapeMarkdown }: typeof import('discord.js') = require('discord.js');
const { COLORS, MAX_DESCRIPTION, clip, lines, person, place, role, when }: import('./text.ts').Api = require('./text.ts');
import type { Card } from './sender.ts';
import type { Category } from './store.ts';

// Turns an entry of Discord's audit log into a card. The audit log says who did it and why, which the plain
// gateway events don't.

type Entry = import('discord.js').GuildAuditLogsEntry;
type Guild = import('discord.js').Guild;
type Change = { key: string; old?: Json; new?: Json };

const ACTIONS: Record<number, [Category, string, keyof typeof COLORS]> = {
	[Event.GuildUpdate]: ['server', '服务器设置变更', 'changed'],
	[Event.ChannelCreate]: ['server', '建立频道', 'added'],
	[Event.ChannelUpdate]: ['server', '频道变更', 'changed'],
	[Event.ChannelDelete]: ['server', '删除频道', 'removed'],
	[Event.ChannelOverwriteCreate]: ['server', '新增频道权限', 'added'],
	[Event.ChannelOverwriteUpdate]: ['server', '频道权限变更', 'changed'],
	[Event.ChannelOverwriteDelete]: ['server', '移除频道权限', 'removed'],
	[Event.MemberKick]: ['moderation', '踢出成员', 'removed'],
	[Event.MemberPrune]: ['moderation', '清除不活跃成员', 'removed'],
	[Event.MemberBanAdd]: ['moderation', '封禁成员', 'removed'],
	[Event.MemberBanRemove]: ['moderation', '解除封禁', 'added'],
	[Event.MemberUpdate]: ['members', '成员资料变更', 'changed'],
	[Event.MemberRoleUpdate]: ['members', '成员身分组变更', 'changed'],
	[Event.MemberMove]: ['moderation', '移动语音成员', 'changed'],
	[Event.MemberDisconnect]: ['moderation', '中断成员的语音', 'removed'],
	[Event.BotAdd]: ['members', '加入机器人', 'added'],
	[Event.RoleCreate]: ['server', '建立身分组', 'added'],
	[Event.RoleUpdate]: ['server', '身分组变更', 'changed'],
	[Event.RoleDelete]: ['server', '删除身分组', 'removed'],
	[Event.InviteCreate]: ['server', '建立邀请', 'added'],
	[Event.InviteUpdate]: ['server', '邀请变更', 'changed'],
	[Event.InviteDelete]: ['server', '删除邀请', 'removed'],
	[Event.WebhookCreate]: ['server', '建立 Webhook', 'added'],
	[Event.WebhookUpdate]: ['server', 'Webhook 变更', 'changed'],
	[Event.WebhookDelete]: ['server', '删除 Webhook', 'removed'],
	[Event.EmojiCreate]: ['server', '新增表情', 'added'],
	[Event.EmojiUpdate]: ['server', '表情变更', 'changed'],
	[Event.EmojiDelete]: ['server', '删除表情', 'removed'],
	[Event.MessagePin]: ['messages', '置顶讯息', 'added'],
	[Event.MessageUnpin]: ['messages', '取消置顶', 'removed'],
	[Event.IntegrationCreate]: ['server', '新增整合', 'added'],
	[Event.IntegrationUpdate]: ['server', '整合变更', 'changed'],
	[Event.IntegrationDelete]: ['server', '移除整合', 'removed'],
	[Event.StageInstanceCreate]: ['server', '开始舞台', 'added'],
	[Event.StageInstanceUpdate]: ['server', '舞台变更', 'changed'],
	[Event.StageInstanceDelete]: ['server', '结束舞台', 'removed'],
	[Event.StickerCreate]: ['server', '新增贴图', 'added'],
	[Event.StickerUpdate]: ['server', '贴图变更', 'changed'],
	[Event.StickerDelete]: ['server', '删除贴图', 'removed'],
	[Event.GuildScheduledEventCreate]: ['server', '建立活动', 'added'],
	[Event.GuildScheduledEventUpdate]: ['server', '活动变更', 'changed'],
	[Event.GuildScheduledEventDelete]: ['server', '删除活动', 'removed'],
	[Event.ThreadCreate]: ['server', '建立讨论串', 'added'],
	[Event.ThreadUpdate]: ['server', '讨论串变更', 'changed'],
	[Event.ThreadDelete]: ['server', '删除讨论串', 'removed'],
	[Event.ApplicationCommandPermissionUpdate]: ['server', '指令权限变更', 'changed'],
	[Event.SoundboardSoundCreate]: ['server', '新增音效', 'added'],
	[Event.SoundboardSoundUpdate]: ['server', '音效变更', 'changed'],
	[Event.SoundboardSoundDelete]: ['server', '删除音效', 'removed'],
	[Event.AutoModerationRuleCreate]: ['moderation', '建立 AutoMod 规则', 'added'],
	[Event.AutoModerationRuleUpdate]: ['moderation', 'AutoMod 规则变更', 'changed'],
	[Event.AutoModerationRuleDelete]: ['moderation', '删除 AutoMod 规则', 'removed'],
	[Event.AutoModerationBlockMessage]: ['moderation', 'AutoMod 拦下讯息', 'removed'],
	[Event.AutoModerationFlagToChannel]: ['moderation', 'AutoMod 标记讯息', 'changed'],
	[Event.AutoModerationUserCommunicationDisabled]: ['moderation', 'AutoMod 禁言成员', 'removed'],
	[Event.AutoModerationQuarantineUser]: ['moderation', 'AutoMod 隔离成员', 'removed'],
	[Event.OnboardingPromptCreate]: ['server', '新增引导问题', 'added'],
	[Event.OnboardingPromptUpdate]: ['server', '引导问题变更', 'changed'],
	[Event.OnboardingPromptDelete]: ['server', '删除引导问题', 'removed'],
	[Event.OnboardingCreate]: ['server', '建立新成员引导', 'added'],
	[Event.OnboardingUpdate]: ['server', '新成员引导变更', 'changed'],
	[Event.HomeSettingsCreate]: ['server', '建立服务器指南', 'added'],
	[Event.HomeSettingsUpdate]: ['server', '服务器指南变更', 'changed'],
	[Event.VoiceChannelStatusCreate]: ['voice', '设置语音频道状态', 'changed'],
	[Event.VoiceChannelStatusDelete]: ['voice', '清除语音频道状态', 'removed'],
};

const LABELS: Record<string, string> = {
	name: '名称', nick: '昵称', topic: '主题', description: '说明', type: '类型', position: '位置', nsfw: '年龄限制',
	rate_limit_per_user: '慢速模式（秒）', bitrate: '位元率', user_limit: '人数上限', parent_id: '分类', channel_id: '频道',
	color: '颜色', hoist: '分开显示', mentionable: '可以被提及', code: '邀请码', max_uses: '使用次数上限', max_age: '有效时间（秒）',
	temporary: '临时成员', archived: '封存', locked: '锁定', auto_archive_duration: '自动封存（分钟）', invitable: '可以邀请他人',
	mute: '静音', deaf: '拒听', communication_disabled_until: '禁言到', owner_id: '拥有者', verification_level: '验证等级',
	explicit_content_filter: '内容过滤', default_message_notifications: '默认通知', mfa_level: '管理要求两步验证',
	afk_channel_id: 'AFK 频道', afk_timeout: 'AFK 时间（秒）', system_channel_id: '系统讯息频道', rules_channel_id: '规则频道',
	public_updates_channel_id: '社群更新频道', vanity_url_code: '自订邀请网址', preferred_locale: '语言', enabled: '启用',
	location: '地点', status: '状态', tags: '标签', emoji_name: '表情', icon_hash: '图标', avatar_hash: '头像',
	splash_hash: '邀请背景', banner_hash: '横幅', image_hash: '图片',
};
const CHANNEL_TYPES: Record<number, string> = { 0: '文字', 2: '语音', 4: '分类', 5: '公告', 13: '舞台', 15: '论坛', 16: '媒体' };
// Shown another way, or only meaningful to Discord.
const SKIPPED = new Set(['id', 'permissions', 'allow', 'deny', '$add', '$remove', 'permission_overwrites', 'inviter_id', 'guild_id', 'application_id', 'uses', 'flags']);
const CHANNEL_KEYS = new Set(['parent_id', 'channel_id', 'afk_channel_id', 'system_channel_id', 'rules_channel_id', 'public_updates_channel_id']);

function show(key: string, value: Json): string {
	if (value === undefined || value === null || value === '') return '无';
	if (typeof value === 'boolean') return value ? '是' : '否';
	if (key === 'type') return CHANNEL_TYPES[value] ?? String(value);
	if (CHANNEL_KEYS.has(key)) return `<#${value}>`;
	if (key === 'owner_id') return `<@${value}>`;
	if (key === 'communication_disabled_until') return when(value);
	if (key === 'color') return `#${Number(value).toString(16).padStart(6, '0')}`;
	return escapeMarkdown(clip(typeof value === 'object' ? JSON.stringify(value) : String(value), 300));
}

const permissionNames = (bits: bigint) => new PermissionsBitField(bits).toArray().join('、');
const bits = (value: Json) => BigInt(value ?? 0);

// A role's permissions, or what a channel allows and denies.
function permissionRows(changes: Change[]): [string, string][] {
	const labels: Record<string, [string, string]> = {
		permissions: ['加上权限', '拿掉权限'],
		allow: ['改成允许', '不再允许'],
		deny: ['改成禁止', '不再禁止'],
	};
	return changes.filter(({ key }) => key in labels).flatMap((change): [string, string][] => {
		const [before, after] = [bits(change.old), bits(change.new)];
		return [
			[labels[change.key][0], permissionNames(after & ~before)],
			[labels[change.key][1], permissionNames(before & ~after)],
		];
	});
}

const isOverwrite = ({ action }: Entry) => [Event.ChannelOverwriteCreate, Event.ChannelOverwriteUpdate, Event.ChannelOverwriteDelete].includes(action as number);

function changeRows(entry: Entry, guild: Guild): [string, string][] {
	const updates = entry.actionType === 'Update';
	const rows = (entry.changes as Change[])
		// What something was made with is mostly defaults: only the settings that have a name are worth a line.
		.filter(({ key }) => !SKIPPED.has(key) && (updates || (key in LABELS && key !== 'name')))
		// Of a channel permission it says whether it is for a role or a member.
		.filter(({ key }) => key !== 'type' || (entry.targetType === 'Channel' && !isOverwrite(entry)))
		.map((change): [string, string] => {
			const label = LABELS[change.key] ?? change.key;
			if (change.key.endsWith('_hash')) return [label, change.new ? '已更换' : '已移除'];
			if (updates) return [label, `${show(change.key, change.old)} → ${show(change.key, change.new)}`];
			return [label, show(change.key, change.new ?? change.old)];
		});
	const roles = (key: string) => (entry.changes as Change[]).filter((change) => change.key === key)
		.flatMap((change) => change.new ?? []).map((one: Json) => role(one, !guild.roles.cache.has(one.id))).join(' ');
	return [['加上', roles('$add')], ['拿掉', roles('$remove')], ...rows, ...permissionRows(entry.changes as Change[])];
}

function describeTarget({ action, actionType, targetType, targetId, target, changes }: Entry, guild: Guild) {
	const thing = target as Json;
	const named = (changes as Change[]).find(({ key }) => key === 'name');
	const name = thing?.name ?? named?.new ?? named?.old;
	if (targetType === 'Invite') return thing?.code;
	if (!targetId) return null;
	// discord.js has no target type for the newer actions.
	const isPerson = targetType === 'User' || targetType === 'Message' || action === Event.AutoModerationQuarantineUser;
	if (isPerson) return person(targetId, thing);
	const isPlace = targetType === 'Channel' || targetType === 'Thread' || action === Event.VoiceChannelStatusCreate || action === Event.VoiceChannelStatusDelete;
	if (isPlace) return place({ id: targetId, name }, actionType === 'Delete' || !guild.channels.cache.has(targetId));
	if (targetType === 'Role') return role({ id: targetId, name }, actionType === 'Delete' || !guild.roles.cache.has(targetId));
	return name ? escapeMarkdown(name) : targetId;
}

// What only some actions come with.
function extraRows(entry: Entry, guild: Guild): [string, string | false][] {
	const extra = entry.extra as Json;
	if (!extra) return [];
	if (isOverwrite(entry)) {
		// A GuildMember from the guild's cache; or only the id and the type when it isn't there. Never a User
		// (discord.js, GuildAuditLogsEntry.js).
		const isMember = Number(extra.type) === 1 || Boolean(extra.user);
		return [['权限给谁', isMember ? person(extra.id, extra.user ?? guild.client.users.cache.get(extra.id)) : role(extra, !guild.roles.cache.has(extra.id))]];
	}
	return [
		['频道', Boolean(extra.channel?.id) && place(extra.channel)],
		['讯息', Boolean(extra.messageId) && `https://discord.com/channels/${guild.id}/${extra.channel.id}/${extra.messageId}`],
		['人数', entry.targetType === 'User' && Boolean(extra.removed ?? extra.count) && String(extra.removed ?? extra.count)],
		['几天没上线', Boolean(extra.days) && String(extra.days)],
		['规则', Boolean(extra.autoModerationRuleName) && escapeMarkdown(extra.autoModerationRuleName)],
	];
}

function classify(entry: Entry): [Category, string, keyof typeof COLORS] {
	if (entry.action === Event.MemberUpdate) {
		const changes = entry.changes as Change[];
		const timeout = changes.find(({ key }) => key === 'communication_disabled_until');
		if (timeout) return timeout.new ? ['moderation', '禁言成员', 'removed'] : ['moderation', '解除禁言', 'added'];
		if (changes.some(({ key }) => key === 'mute' || key === 'deaf')) return ['moderation', '语音静音／拒听变更', 'changed'];
	}
	return ACTIONS[entry.action as number] ?? ['server', `其他变更（${entry.action}）`, 'other'];
}

function auditCard(entry: Entry, guild: Guild): { category: Category; card: Card } {
	const [category, title, color] = classify(entry);
	return {
		category,
		card: {
			embed: {
				title,
				color: COLORS[color],
				description: clip(lines([
					['对象', describeTarget(entry, guild)],
					['操作者', entry.executorId && person(entry.executorId, entry.executor)],
					...extraRows(entry, guild),
					['理由', entry.reason && escapeMarkdown(entry.reason)],
					...changeRows(entry, guild),
				]), MAX_DESCRIPTION),
				footer: entry.targetId ? { text: `ID ${entry.targetId}` } : undefined,
				timestamp: entry.createdAt.toISOString(),
			},
		},
	};
}

const api = { auditCard };
module.exports = api;
export type Api = typeof api;
