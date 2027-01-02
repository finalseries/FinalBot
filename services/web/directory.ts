import type { Json } from '../types.ts';
const { createCache }: import('./cache.ts').Api = require('./cache.ts');
const { allows, permissionsOf }: import('../serverLog/permissions.ts').Api = require('../serverLog/permissions.ts');
const { managedGuilds }: import('./discord.ts').Api = require('./discord.ts');
import type { ManagedGuild } from './discord.ts';

// What the API (api.ts) and the server log (serverLog.ts) ask Discord as the bot: what a server is called, its
// channels, and what somebody may do there.
// Only single requests; the bot's own connection is another process.

const LIFETIME_MS = 5 * 60 * 1000;
// Somebody choosing a channel has often just made it, or just gave the bot a permission.
const FRESH_MS = 10 * 1000;

const VIEW_CHANNEL = 1n << 10n;
const CATEGORY = 4;
// Voice and stage.
const VOICE = [2, 13];

interface GuildInfo {
	id: string;
	name: string;
	icon: string | null;
	members: number | null;
}

interface ChannelAccess {
	id: string;
	name: string;
	type: number;
	parentId: string | null;
	// Everybody in the server can see it.
	public: boolean;
	// The person who asks can see it.
	visible: boolean;
	// What the bot may do there.
	bot: bigint;
}

// rest: discord.js' REST client, which waits its turn when Discord limits requests.
function createDirectory(rest: { get: (route: `/${string}`, options?: Json) => Promise<unknown> }) {
	const guilds = createCache<Json>(LIFETIME_MS);
	const members = createCache<Json>(LIFETIME_MS);

	// null: the bot isn't there, or there is no such server or member.
	const read = (route: `/${string}`, query?: Record<string, string>): Promise<Json> =>
		rest.get(route, query && { query: new URLSearchParams(query) }).catch((error: Json) => {
			if (error.status === 403 || error.status === 404) return null;
			throw error;
		});
	const readGuild = (id: string) => guilds(id, () => read(`/guilds/${id}`, { with_counts: 'true' }));

	async function guild(id: string): Promise<GuildInfo | null> {
		const found = await readGuild(id);
		if (!found) return null;
		return {
			id,
			name: found.name,
			icon: found.icon ? `https://cdn.discordapp.com/icons/${id}/${found.icon}.webp?size=96` : null,
			members: found.approximate_member_count ?? null,
		};
	}

	// The same rule as on the web page. null: may not look at this server's numbers.
	async function access(id: string, userId: string): Promise<ManagedGuild | null> {
		const found = await readGuild(id);
		const member = found && await members(`${id} ${userId}`, () => read(`/guilds/${id}/members/${userId}`));
		if (!member) return null;
		// The role with the server's own id is @everyone.
		const has = new Set<string>([id, ...member.roles]);
		const permissions = found.roles.filter((role: Json) => has.has(role.id)).reduce((all: bigint, role: Json) => all | BigInt(role.permissions), 0n);
		return managedGuilds([{ ...found, owner: found.owner_id === userId, permissions }])[0] ?? null;
	}

	// Every channel, in Discord's order, and what the bot may do in the server as a whole.
	const fresh = createCache<{ bot: bigint; channels: ChannelAccess[] } | null>(FRESH_MS);
	const channels = (id: string, userId: string) => fresh(`${id} ${userId}`, async () => {
		const me = await members('me', () => read('/users/@me'));
		const [found, list, bot, person] = await Promise.all([
			read(`/guilds/${id}`), read(`/guilds/${id}/channels`), me && read(`/guilds/${id}/members/${me.id}`), read(`/guilds/${id}/members/${userId}`),
		]);
		if (!found || !list || !bot || !person) return null;
		const can = (member: { id: string; roles: string[] }, channel: Json) => permissionsOf(found, member, channel);
		const sees = (member: { id: string; roles: string[] }, channel: Json) => allows(can(member, channel), VIEW_CHANNEL);
		const positions = new Map<string, number>(list.map((channel: Json) => [channel.id, channel.position]));
		// Text before voice; channels without a category come first.
		const order = ({ parent_id: parent, type, position }: Json) => [type === CATEGORY ? position : parent ? positions.get(parent) ?? -1 : -1, type === CATEGORY ? -1 : Number(VOICE.includes(type)), position];
		const compare = (a: number[], b: number[]) => a.map((value, i) => value - b[i]).find(Boolean) ?? 0;
		return {
			bot: permissionsOf(found, { id: me.id, roles: bot.roles }),
			channels: [...list].sort((a, b) => compare(order(a), order(b))).map((channel: Json) => ({
				id: channel.id,
				name: channel.name,
				type: channel.type,
				parentId: channel.parent_id ?? null,
				public: sees({ id: '', roles: [] }, channel),
				visible: sees({ id: userId, roles: person.roles }, channel),
				bot: can({ id: me.id, roles: bot.roles }, channel),
			})),
		};
	});

	return { guild, access, channels };
}

type Directory = ReturnType<typeof createDirectory>;

const api = { createDirectory };
module.exports = api;
export type Api = typeof api;
export type { ChannelAccess, Directory, GuildInfo };
