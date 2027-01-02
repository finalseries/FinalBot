import type { Json } from '../types.ts';
const { PermissionFlagsBits, PermissionsBitField }: typeof import('discord.js') = require('discord.js');

// Who may do what in a channel, for the bot (/logger) and for the web page, which has no cache of the server.

// To post a log entry; the file is the text of messages deleted in bulk.
const NEEDED = [
	[PermissionFlagsBits.ViewChannel, '查看频道'],
	[PermissionFlagsBits.SendMessages, '发送消息'],
	[PermissionFlagsBits.EmbedLinks, '嵌入链接'],
	[PermissionFlagsBits.AttachFiles, '附加文件'],
] as const;

const allows = (permissions: bigint, bit: bigint) => (permissions & bit) === bit;
const missingToPost = (permissions: bigint) => NEEDED.filter(([bit]) => !allows(permissions, bit)).map(([, name]) => name);

// guild, member and channel as Discord's API gives them. Without a channel: in the server as a whole.
function permissionsOf(guild: Json, member: { id: string; roles: string[] }, channel?: Json): bigint {
	if (guild.owner_id === member.id) return PermissionsBitField.All;
	// The role with the server's own id is @everyone.
	const has = new Set([guild.id, ...member.roles]);
	let permissions: bigint = guild.roles.filter((role: Json) => has.has(role.id)).reduce((all: bigint, role: Json) => all | BigInt(role.permissions), 0n);
	if (allows(permissions, PermissionFlagsBits.Administrator)) return PermissionsBitField.All;
	const overwrites: Json[] = channel?.permission_overwrites ?? [];
	// Discord's order: everyone, then all the roles together, then the member.
	for (const group of [[guild.id], member.roles, [member.id]]) {
		const own = overwrites.filter(({ id }) => group.includes(id));
		permissions &= ~own.reduce((all: bigint, { deny }) => all | BigInt(deny), 0n);
		permissions |= own.reduce((all: bigint, { allow }) => all | BigInt(allow), 0n);
	}
	// A channel one can't see allows nothing.
	return channel && !allows(permissions, PermissionFlagsBits.ViewChannel) ? 0n : permissions;
}

const api = { NEEDED, allows, missingToPost, permissionsOf };
module.exports = api;
export type Api = typeof api;
