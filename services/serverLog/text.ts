const { escapeMarkdown }: typeof import('discord.js') = require('discord.js');

// How people, channels and quoted text look in a log card.

const COLORS = { added: 0x57f287, changed: 0xfee75c, removed: 0xed4245, other: 0x5865f2 } as const;
// An embed's description holds 4096 characters, and the embeds of one message 6000 together.
const MAX_DESCRIPTION = 4000;

function clip(text: string, limit: number) {
	if (text.length <= limit) return text;
	// Half of a surrogate pair is not valid text.
	return `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

// Every line is marked, so what somebody wrote can't pass for a line of the log itself.
const quote = (text: string, limit: number) => clip(text.replace(/^/gm, '> '), limit);

// A mention shows what somebody is called in the server, which changes: the username is added.
const named = (mention: string, name?: string | null) => (name ? `${mention}（${escapeMarkdown(name)}）` : mention);
const person = (id: string, user?: { username?: string | null } | null) => named(`<@${id}>`, user?.username);
// A channel's or role's mention says its name as long as it exists. gone: it doesn't, or soon won't.
const place = ({ id, name }: { id: string; name?: string | null }, gone = false) => named(`<#${id}>`, gone ? name : null);
const role = ({ id, name }: { id: string; name?: string | null }, gone = false) => named(`<@&${id}>`, gone ? name : null);
const when = (time: number | string | Date, style = 'f') => `<t:${Math.floor(new Date(time).getTime() / 1000)}:${style}>`;

// [label, value] rows; a row without a value is left out.
const lines = (rows: [string, string | null | undefined | false][]) =>
	rows.filter(([, value]) => value).map(([label, value]) => `**${label}**：${value}`).join('\n');

const api = { COLORS, MAX_DESCRIPTION, clip, lines, person, place, quote, role, when };
module.exports = api;
export type Api = typeof api;
