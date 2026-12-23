import type { Json } from '../types.ts';

// Signing in with Discord, and which servers somebody may look at.

const API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 10 * 1000;
const SCOPE = 'identify guilds';
const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;

interface ManagedGuild {
	id: string;
	name: string;
	icon: string | null;
	// The owner and administrators see every channel; "manage server" alone doesn't.
	seesAll: boolean;
}

interface DiscordUser {
	id: string;
	name: string;
	avatar: string | null;
}

// Discord no longer accepts the sign-in: only signing in again helps.
class SignedOut extends Error {}

function managedGuilds(guilds: Json[]): ManagedGuild[] {
	const managed: ManagedGuild[] = [];
	for (const { id, name, icon, owner, permissions } of guilds) {
		const bits = BigInt(permissions ?? 0);
		const seesAll = owner === true || (bits & ADMINISTRATOR) !== 0n;
		if (!seesAll && !(bits & MANAGE_GUILD)) continue;
		managed.push({ id, name, icon: icon ? `https://cdn.discordapp.com/icons/${id}/${icon}.webp?size=96` : null, seesAll });
	}
	return managed;
}

function createDiscord({ clientId, clientSecret, redirectUri, request = fetch }: {
	clientId: string;
	clientSecret: string;
	redirectUri: string;
	request?: typeof fetch;
}) {
	const form = (path: string, fields: Record<string, string>) => request(`${API}${path}`, {
		method: 'POST',
		headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}` },
		body: new URLSearchParams(fields),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});

	async function read(path: string, token: string): Promise<Json> {
		const response = await request(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
		if (response.status === 401) throw new SignedOut('Discord refused the token');
		if (!response.ok) throw new Error(`Discord answered HTTP ${response.status}`);
		return response.json();
	}

	function authorizeUrl(state: string) {
		// prompt=none: straight through for whoever agreed before.
		const query = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: SCOPE, state, prompt: 'none' });
		return `https://discord.com/oauth2/authorize?${query}`;
	}

	async function exchange(code: string): Promise<{ token: string; expiresAt: number }> {
		const response = await form('/oauth2/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
		if (!response.ok) throw new Error(`Discord answered HTTP ${response.status} to the sign-in`);
		const { access_token: token, expires_in: seconds, scope } = await response.json() as Json;
		if (!token || !String(scope).split(' ').includes('guilds')) throw new Error('Discord gave no access to the server list');
		return { token, expiresAt: Date.now() + seconds * 1000 };
	}

	async function user(token: string): Promise<DiscordUser> {
		const { id, username, global_name: globalName, avatar } = await read('/users/@me', token);
		return { id, name: globalName ?? username, avatar: avatar ? `https://cdn.discordapp.com/avatars/${id}/${avatar}.webp?size=96` : null };
	}

	const guilds = async (token: string) => managedGuilds(await read('/users/@me/guilds', token));
	const revoke = (token: string) => form('/oauth2/token/revoke', { token, token_type_hint: 'access_token' });

	return { authorizeUrl, exchange, user, guilds, revoke };
}

const api = { createDiscord, managedGuilds, SignedOut };
module.exports = api;
export type Api = typeof api;
export type { DiscordUser, ManagedGuild };
