import type { Json } from '../types.ts';
// The watched button still needs the current rating and watch history from Trakt.
const { movieRequest, adminApiEnabled }: import('../adminApi.ts').Api = require('../adminApi.ts');

const REQUEST_TIMEOUT_MS = 30 * 1000;
// Lists like /watched come back 100 items per page; follow the pages up to this many.
const PAGE_LIMIT = 100;
const MAX_PAGES = 50;

class TraktUserError extends Error {}

// { pageCount, body } of one GET; path may carry a query string.
async function request(path: string) {
	const [pathname, query = ''] = path.split('?');
	const params = Object.fromEntries(new URLSearchParams(query));
	const { status, pageCount, body } = await movieRequest('POST', '/sources/trakt', { path: pathname, params }, REQUEST_TIMEOUT_MS);
	if (status === 404) throw new TraktUserError('找不到这个 Trakt 用户');
	if (status === 401 || status === 403) throw new TraktUserError('这个 Trakt 帐号不是公开的');
	if (status < 200 || status >= 300) throw new Error(`Trakt ${pathname} returned HTTP ${status}`);
	return { pageCount, body };
}

// Every item of a list, across pages. Paginated lists say so in X-Pagination-Page-Count;
// unpaginated ones (e.g. ratings) return everything in one go.
async function traktAll(path: string) {
	const items = [];
	for (let page = 1; page <= MAX_PAGES; page++) {
		const response = await request(`${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=${PAGE_LIMIT}`);
		items.push(...response.body);
		const pageCount = response.pageCount ?? 1;
		if (pageCount > MAX_PAGES) throw new TraktUserError('观看记录超过当前同步上限，未保存不完整统计');
		if (page >= pageCount) break;
	}
	return items;
}

// Where a user stands with one movie on Trakt, for the 「看过了」 button: their rating (or null),
// whether it's in their watch history, and the movie's Trakt page for rating it.
// Resolves to { rating, watched, url }.
async function fetchMovieStatus(userSlug: string, tmdbId: number | string) {
	const user = encodeURIComponent(userSlug);
	const [{ body: found }, ratings, watched] = await Promise.all([
		request(`/search/tmdb/${tmdbId}?type=movie`),
		traktAll(`/users/${user}/ratings/movies`),
		traktAll(`/users/${user}/watched/movies`),
	]);
	const movieSlug = found.find((result: Json) => result.type === 'movie')?.movie?.ids?.slug;
	const isThis = (entry: Json) => entry.movie?.ids?.tmdb === Number(tmdbId);
	return {
		rating: ratings.find(isThis)?.rating ?? null,
		watched: watched.some(isThis),
		url: movieSlug ? `https://trakt.tv/movies/${movieSlug}` : `https://trakt.tv/search?query=${encodeURIComponent(String(tmdbId))}`,
	};
}

const api = {
	traktEnabled: adminApiEnabled,
	fetchMovieStatus,
	TraktUserError,
};
module.exports = api;
export type Api = typeof api;
