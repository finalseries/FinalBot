import type { Json } from '../types.ts';

// Shapes of the movie features. Types only: Node strips this file to nothing at run time.

export type MovieKind = 'now' | 'upcoming';
export type CardType = MovieKind | 'reminder';

export interface RatedFilm {
	id: number;
	title: string;
	rating: number;
}

export interface FavouritePerson {
	id: number;
	name: string;
	role: string;
	character?: string;
	photo?: string | null;
	films: RatedFilm[];
}

export interface HistoryItem {
	type: 'movie' | 'tv';
	id: number;
	title: string;
	rating: number | null;
	similarity?: number;
}

// The stored taste profile with its lookups rebuilt (taste.ts loadTaste).
export interface Taste {
	mean: number;
	showMean: number;
	showRatingCount: number;
	ratingCount: number;
	watchedCount: number;
	knownCount: number;
	historyItems: HistoryItem[];
	seenIds: Set<number>;
	ratingByTmdb: Map<number, number>;
	genres: Map<number, Json>;
	people: Map<number, Json>;
	ratings: { rating: number; movie: { ids: { tmdb: number }; title: string } }[];
}

// One movie the recommender has judged for a subscriber, as the admin stores it.
export interface MovieRecord {
	title: string;
	decision?: 'recommend' | 'reject';
	reason?: string;
	predictedRating?: number | null;
	rating?: number;
	rewatch?: boolean;
	kind?: CardType;
	releaseDate?: string | null;
	featuredPeople?: FavouritePerson[];
	formats?: string[];
	filmedInImax?: boolean;
	formatsHash?: string | null;
	evaluatedAt?: string;
	sentAt?: string;
	sentKind?: string;
	remindedAt?: string;
	feedback?: string;
}

export type MovieRecords = Record<string, MovieRecord>;

export interface Subscriber {
	userId: string;
	region: string;
	revision: number;
	traktUser: string;
	traktName?: string | null;
}

// A movie showing or coming in a region. details is TMDB's own answer.
export interface RegionEntry {
	details: Json;
	releaseDate: string | null;
	rereleaseYear: string | null;
	kind: MovieKind;
}

export interface RegionData {
	region: string;
	entries: RegionEntry[];
	byId: Map<number, RegionEntry>;
}

export interface MovieMatch {
	score: number;
	likedPeople: string[];
	likedGenres: string[];
}

export interface Candidate extends RegionEntry {
	match: MovieMatch;
	favourites: FavouritePerson[];
	similar?: HistoryItem[];
	formatSentences?: string[];
	formatsHash?: string | null;
}

export interface Verdict {
	recommend: boolean;
	reason: string;
	predictedRating: number | null;
	featuredPersonIds: number[];
	formats?: string[];
	filmedInImax?: boolean;
}

export interface MovieCard {
	id: number;
	entry: Omit<RegionEntry, 'kind'>;
	record: MovieRecord;
	type: CardType;
}
