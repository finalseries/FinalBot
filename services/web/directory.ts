import type { Json } from '../types.ts';
const { createCache }: import('./cache.ts').Api = require('./cache.ts');
const { managedGuilds }: import('./discord.ts').Api = require('./discord.ts');
import type { ManagedGuild } from './discord.ts';

// What the API (api.ts) asks Discord as the bot: what a server is called, and what somebody may do there.
// Only single requests; the bot's own connection is another process.

const LIFETIME_MS = 5 * 60 * 1000;

interface GuildInfo {
	id: string;
	name: string;
	icon: string | null;
	members: number | null;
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

	return { guild, access };
}

type Directory = ReturnType<typeof createDirectory>;

const api = { createDirectory };
module.exports = api;
export type Api = typeof api;
export type { Directory, GuildInfo };
