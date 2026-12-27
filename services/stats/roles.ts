import type { Json } from '../types.ts';
const { PermissionFlagsBits: P, RESTJSONErrorCodes }: typeof import('discord.js') = require('discord.js');
const { isShuttingDown }: import('../lifecycle.ts').Api = require('../lifecycle.ts');
const { getStore }: import('./store.ts').Api = require('./store.ts');

// Roles for active members. store.ts works out who earned one and who no longer does; this hands them
// out, and only ever takes back a role the bot gave itself.

type Guild = import('discord.js').Guild;
type Role = import('discord.js').Role;

// Chatting a lot must never make somebody a moderator.
const POWERS = [
	P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.ManageMessages, P.ManageThreads,
	P.ManageNicknames, P.ManageEvents, P.ManageGuildExpressions, P.KickMembers, P.BanMembers, P.ModerateMembers,
	P.MuteMembers, P.DeafenMembers, P.MoveMembers, P.MentionEveryone, P.ViewAuditLog, P.ViewGuildInsights,
];
// Members per role and run; the rest follow in the next one.
const RUN_LIMIT = 200;
// Whoever left, or already had the role: looked at again after this.
const SKIP_MS = 6 * 60 * 60 * 1000;
const skipUntil = new Map<string, number>();
let nextExpiry = Infinity;

function clearExpiredSkips() {
	if (!skipUntil.size) return;
	const now = Date.now();
	if (now < nextExpiry) return;
	nextExpiry = Infinity;
	for (const [key, until] of skipUntil) {
		if (until <= now) skipUntil.delete(key);
		else nextExpiry = Math.min(nextExpiry, until);
	}
}

function roleProblem(role: Role): string | null {
	if (role.id === role.guild.id) return '不能用 @everyone';
	if (role.managed) return '这是由 Discord 或其他 bot 管理的身分组';
	if (POWERS.some((power) => role.permissions.has(power, false))) return '这个身分组带有管理权限，不能自动发放';
	if (!role.guild.members.me?.permissions.has(P.ManageRoles)) return 'bot 没有「管理身分组」权限';
	if (!role.editable) return '这个身分组排在 bot 的身分组上面，请在服务器设置里把 bot 的往上移';
	return null;
}

async function fetchMember(guild: Guild, userId: string) {
	return guild.members.fetch({ user: userId, force: true }).catch((error: Json) => {
		if (error.code === RESTJSONErrorCodes.UnknownMember || error.code === RESTJSONErrorCodes.UnknownUser) return null;
		throw error;
	});
}

async function giveRole(role: Role, userId: string) {
	const key = `${role.id}:${userId}`;
	if ((skipUntil.get(key) ?? 0) > Date.now()) return false;
	const member = await fetchMember(role.guild, userId);
	// Already there: somebody else gave it, so it isn't the bot's to take back.
	if (!member || member.roles.cache.has(role.id)) {
		const until = Date.now() + SKIP_MS;
		skipUntil.set(key, until);
		// A clock rollback can make the newest entry expire first.
		nextExpiry = Math.min(nextExpiry, until);
		return false;
	}
	await member.roles.add(role, '活跃身分组：达到条件');
	return true;
}

async function takeRole(role: Role, userId: string) {
	const member = await fetchMember(role.guild, userId);
	if (member?.roles.cache.has(role.id)) await member.roles.remove(role, '活跃身分组：不再达到条件');
	return true;
}

async function updateRole(role: Role, { add, remove }: { add: string[]; remove: string[] }) {
	const granted: string[] = [];
	const removed: string[] = [];
	const jobs = [
		...remove.map((userId) => ({ userId, run: takeRole, done: removed })),
		...add.filter((userId) => (skipUntil.get(`${role.id}:${userId}`) ?? 0) <= Date.now()).map((userId) => ({ userId, run: giveRole, done: granted })),
	].slice(0, RUN_LIMIT);
	try {
		for (const { userId, run, done } of jobs) {
			if (isShuttingDown()) break;
			if (await run(role, userId)) done.push(userId);
		}
	}
	finally {
		// Also when Discord refused halfway: what was given must be known, or it is never taken back.
		if (granted.length || removed.length) {
			getStore().saveGrants(role.guild.id, role.id, { granted, removed });
		}
	}
}

async function updateRoles(guild: Guild) {
	clearExpiredSkips();
	for (const change of getStore().roleChanges(guild.id)) {
		const role = guild.roles.cache.get(change.roleId);
		if (!role) {
			getStore().removeRole(guild.id, change.roleId);
			continue;
		}
		const problem = roleProblem(role);
		if (problem) {
			console.warn(`[stats] Not handing out "${role.name}" in ${guild.name}: ${problem}`);
			continue;
		}
		try {
			await updateRole(role, change);
		}
		catch (error) {
			console.warn(`[stats] Could not update who has "${role.name}":`, error.message);
		}
	}
}

const api = { roleProblem, updateRoles };
module.exports = api;
export type Api = typeof api;
