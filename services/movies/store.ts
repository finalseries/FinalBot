import type { Json } from '../types.ts';
import type { MovieRecord, MovieRecords, Subscriber } from './types.ts';
const { AsyncLocalStorage }: typeof import('node:async_hooks') = require('node:async_hooks');
const subscriptionContext = new AsyncLocalStorage<Pick<Subscriber, 'revision'>>();
const { movieRequest }: import('../adminApi.ts').Api = require('../adminApi.ts');

// Admin is authoritative; nothing movie-related is kept in the bot.
const part = (value: string | number) => encodeURIComponent(value);

function getSubscriber(userId: string): Promise<Subscriber | null> {
	return movieRequest('GET', `/subscribers/${part(userId)}`);
}
function listSubscribers(): Promise<Subscriber[]> {
	return movieRequest('GET', '/subscribers');
}
// Turns daily recommendations on for a Discord user whose profile exists (the Trakt account and
// region are entered on the website and linked to the Discord account there). 404 = no profile yet.
function subscribe(userId: string) {
	return movieRequest('PUT', `/subscribers/${part(userId)}`, {});
}
function isNoProfile(error: unknown) {
	return error instanceof Error && /HTTP 404/.test(error.message);
}
// Turns the daily recommendations off; the profile and its statistics stay.
function unsubscribe(userId: string) {
	return movieRequest('DELETE', `/subscribers/${part(userId)}`);
}
// Whose website page a Discord user's movie profile is (siteUserId), or null without a profile.
function profileLink(userId: string) {
	return movieRequest('GET', `/profiles/${part(userId)}`);
}
function userMovies(userId: string): Promise<MovieRecords> {
	return movieRequest('GET', `/records/${part(userId)}`);
}
function updateMovie(userId: string, tmdbId: string | number, fields: Partial<MovieRecord>, revision?: number): Promise<MovieRecord> {
	return movieRequest('PATCH', `/records/${part(userId)}/${part(tmdbId)}`, { data: fields, revision: revision ?? subscriptionContext.getStore()?.revision });
}
async function readCache(namespace: string, keys: (string | number)[]): Promise<Record<string, Json>> {
	const result = {};
	for (let i = 0; i < keys.length; i += 200) {
		const page = await movieRequest('POST', `/cache/${namespace}/read`, { keys: keys.slice(i, i + 200).map(String) });
		if (!page || typeof page !== 'object' || Array.isArray(page)) throw new Error('Invalid movie cache response');
		Object.assign(result, page);
	}
	return result;
}
async function writeCache(namespace: string, items: Record<string, unknown>) {
	const entries = Object.entries(items);
	for (let i = 0; i < entries.length; i += 100) {
		await movieRequest('PUT', `/cache/${namespace}`, { items: Object.fromEntries(entries.slice(i, i + 100)) });
	}
}
// The taste profile admin's statistics sync stored: { taste, syncedAt }, or null before the first sync.
function getTaste(userId: string) {
	return movieRequest('GET', `/taste/${part(userId)}`);
}
// IMDb / Rotten Tomatoes / Metacritic scores by IMDb ID. Admin queries OMDb and caches the answers.
async function fetchPublicRatings(imdbIds: string[]) {
	const result = {};
	const ids = [...new Set(imdbIds)];
	for (let i = 0; i < ids.length; i += 200) {
		Object.assign(result, await movieRequest('POST', '/ratings', { imdbIds: ids.slice(i, i + 200) }));
	}
	return result;
}
const withSubscription = <T>(subscription: Pick<Subscriber, 'revision'>, fn: () => T): T => subscriptionContext.run(subscription, fn);
const api = { withSubscription, getSubscriber, listSubscribers, subscribe, isNoProfile, unsubscribe, profileLink, userMovies, updateMovie, getTaste, readCache, writeCache, fetchPublicRatings };
module.exports = api;
export type Api = typeof api;
