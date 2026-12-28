import { prisma } from '@/lib/prisma';
import { redis } from '@/lib/redis';
import logger from '@/lib/logger';
import {
  tmdbClient,
  malClient,
  MalApiError,
  type MalAnimeListItem,
  type MalAnimeNode,
} from '@/lib/api';
import { CommonMethods } from '@/utils/CommonMethods';
import { revalidatePath, revalidateTag } from 'next/cache';
import { WatchStatus, type Movie, type Show } from '@prisma/client';

export type MalSyncMode = 'smart_merge' | 'overwrite' | 'add_missing';

export interface TmdbTargetMatch {
  tmdbId: string;
  mediaType: 'MOVIE' | 'SHOW';
  tmdbSeason: number | null;
  episodeOffset: number | null;
  matchedTitle?: string;
}

export interface AggregatedTargetEntry {
  tmdbId: string;
  mediaType: 'MOVIE' | 'SHOW';
  fallbackTitle: string;
  status: WatchStatus;
  rating: number | null;
  currentEpisode: number;
  rewatchCount: number;
  tags: string[];
  notes: string | null;
  malIds: number[];
  isActivelyWatching?: boolean;
}

export interface MalUnmatchedEntry {
  malId: number;
  title: string;
  mediaType: string;
  status: string;
}

export interface MalChangedSample {
  id: string;
  mediaType: 'MOVIE' | 'SHOW';
  name: string;
  action: 'added' | 'updated';
  status: WatchStatus;
}

export interface MalSyncResult {
  malUsername: string;
  syncedAt: string;
  mode: MalSyncMode;
  summary: {
    totalMalEntries: number;
    resolvedTitles: number;
    added: number;
    updated: number;
    unchanged: number;
    skippedNonMedia: number;
    unmatchedCount: number;
  };
  unmatched: MalUnmatchedEntry[];
  changedSamples: MalChangedSample[];
}

// Tuple cached in Redis & memory: [tmdbId, isTv (1=SHOW, 0=MOVIE), tmdbSeason, epOffset, imdbId]
type FribbCompactTuple = [number | null, 0 | 1 | null, number | null, number | null, string | null];

interface FribbRawEntry {
  mal_id?: number;
  type?: string;
  themoviedb_id?: {
    tv?: number;
    movie?: number[];
  };
  imdb_id?: string[];
  season?: {
    tmdb?: number;
  };
  episode_offset?: {
    tmdb?: number;
  };
}

const FRIBB_URLS = [
  'https://cdn.jsdelivr.net/gh/Fribb/anime-lists@master/anime-list-mini.json',
  'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json',
];
const FRIBB_CACHE_KEY = 'mal:fribb:index:v2';
const FRIBB_TTL_SECONDS = 24 * 60 * 60;
const FALLBACK_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;
const NON_TRACKABLE_MAL_TYPES = new Set(['music', 'pv', 'cm']);
const ANIMATION_GENRE_ID = 16;

let memoryFribbMap: Map<number, FribbCompactTuple> | null = null;
let memoryFribbExpiresAt = 0;

/** Test helper to clear the in-memory Fribb mapping cache between unit tests. */
export function clearMalMappingCacheForTests() {
  memoryFribbMap = null;
  memoryFribbExpiresAt = 0;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}

function tupleMapFromRecord(
  record: Record<string, FribbCompactTuple>
): Map<number, FribbCompactTuple> {
  const map = new Map<number, FribbCompactTuple>();
  for (const [k, v] of Object.entries(record)) {
    const id = Number(k);
    if (!Number.isNaN(id) && Array.isArray(v)) {
      map.set(id, v);
    }
  }
  return map;
}

async function fetchFribbRaw(): Promise<FribbRawEntry[]> {
  let lastError: unknown;
  for (const url of FRIBB_URLS) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const parsed = (await res.json()) as FribbRawEntry[];
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch (err) {
      lastError = err;
      logger.warn('Failed fetching Fribb anime-lists source', {
        url,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  throw new MalApiError(
    `Failed to load anime ID mapping database: ${lastError instanceof Error ? lastError.message : 'unknown error'}`,
    502
  );
}

/**
 * Load compact MAL -> TMDB/IMDb index from memory, Redis, or Fribb/anime-lists CDN.
 */
export async function getFribbMappingIndex(): Promise<Map<number, FribbCompactTuple>> {
  if (memoryFribbMap && Date.now() < memoryFribbExpiresAt) {
    return memoryFribbMap;
  }

  try {
    const cached = await redis.get(FRIBB_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached) as Record<string, FribbCompactTuple>;
      memoryFribbMap = tupleMapFromRecord(parsed);
      memoryFribbExpiresAt = Date.now() + FRIBB_TTL_SECONDS * 1000;
      return memoryFribbMap;
    }
  } catch (err) {
    logger.warn('Failed reading Fribb index from Redis', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const rawList = await fetchFribbRaw();
  const compactRecord: Record<string, FribbCompactTuple> = {};

  for (const entry of rawList) {
    if (!entry.mal_id) continue;
    const tmdbTv = entry.themoviedb_id?.tv;
    const tmdbMovie = entry.themoviedb_id?.movie?.[0];
    const imdbId = entry.imdb_id?.[0] ?? null;

    let tmdbId: number | null = null;
    let isTv: 0 | 1 | null = null;

    if (entry.type === 'MOVIE') {
      if (typeof tmdbMovie === 'number') {
        tmdbId = tmdbMovie;
        isTv = 0;
      }
      // Never map Fribb MOVIE entries onto a TV show's Season 0 specials; fall back to IMDb/TMDB movie lookup instead.
    } else if (typeof tmdbTv === 'number') {
      tmdbId = tmdbTv;
      isTv = 1;
    } else if (typeof tmdbMovie === 'number') {
      tmdbId = tmdbMovie;
      isTv = 0;
    }

    if (tmdbId === null && !imdbId) continue;

    compactRecord[String(entry.mal_id)] = [
      tmdbId,
      isTv,
      typeof entry.season?.tmdb === 'number' ? entry.season.tmdb : null,
      typeof entry.episode_offset?.tmdb === 'number' ? entry.episode_offset.tmdb : null,
      imdbId,
    ];
  }

  memoryFribbMap = tupleMapFromRecord(compactRecord);
  memoryFribbExpiresAt = Date.now() + FRIBB_TTL_SECONDS * 1000;

  try {
    await redis.set(FRIBB_CACHE_KEY, JSON.stringify(compactRecord), 'EX', FRIBB_TTL_SECONDS);
  } catch (err) {
    logger.warn('Failed caching Fribb index to Redis', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return memoryFribbMap;
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripSeasonSuffix(title: string, isMovie = false): string {
  let cleaned = title.replace(
    /\b(season\s*\d+|part\s*\d+|\d+(st|nd|rd|th)\s*season|final\s*season|the\s*final\s*chapters)\b/gi,
    ''
  );
  if (isMovie) {
    cleaned = cleaned.replace(/\b(the\s+)?(movie|film)\s*\d*\s*:?/gi, ' ');
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'and', 'movie', 'film']);

function tokenizeForMatch(normTitle: string): string[] {
  return normTitle.split(' ').filter(t => t.length > 0 && !STOP_WORDS.has(t));
}

function extractYear(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const match = dateStr.match(/^(\d{4})/);
  return match ? Number(match[1]) : null;
}

function scoreTmdbCandidate(
  candidate: any,
  malTitles: string[],
  malYear: number | null,
  isMovie: boolean
): number {
  const candTitles = [
    candidate?.title,
    candidate?.name,
    candidate?.original_title,
    candidate?.original_name,
  ]
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map(normalizeTitle);

  if (candTitles.length === 0) return -100;

  let score = 0;
  const genres: number[] = Array.isArray(candidate?.genre_ids) ? candidate.genre_ids : [];
  if (genres.includes(ANIMATION_GENRE_ID)) {
    score += 30;
  }

  let bestTitleScore = 0;
  for (const rawTitle of malTitles) {
    const norm = normalizeTitle(rawTitle);
    const stripped = normalizeTitle(stripSeasonSuffix(rawTitle, isMovie));
    const malTokens = tokenizeForMatch(stripped || norm);
    if (!norm) continue;

    for (const ct of candTitles) {
      if (ct === norm) {
        bestTitleScore = Math.max(bestTitleScore, 50);
      } else if (stripped && ct === stripped) {
        bestTitleScore = Math.max(bestTitleScore, 44);
      } else if (norm.length >= 4 && (ct.includes(norm) || norm.includes(ct))) {
        bestTitleScore = Math.max(bestTitleScore, 22);
      } else if (stripped.length >= 4 && (ct.includes(stripped) || stripped.includes(ct))) {
        bestTitleScore = Math.max(bestTitleScore, 20);
      } else if (malTokens.length >= 2) {
        const candTokens = tokenizeForMatch(ct);
        if (candTokens.length >= 2) {
          const candSet = new Set(candTokens);
          const overlap = malTokens.filter(t => candSet.has(t)).length;
          const containment = overlap / Math.min(malTokens.length, candTokens.length);
          const jaccard = overlap / (malTokens.length + candTokens.length - overlap);
          if (overlap >= 2 && containment >= 0.75 && jaccard >= 0.5) {
            bestTitleScore = Math.max(bestTitleScore, Math.round(jaccard * 38));
          }
        }
      }
    }
  }

  if (bestTitleScore === 0) return -100;
  score += bestTitleScore;

  const candYear = extractYear(isMovie ? candidate?.release_date : candidate?.first_air_date);
  if (malYear && candYear) {
    const diff = Math.abs(malYear - candYear);
    if (diff === 0) score += 25;
    else if (diff === 1) score += 10;
    else if (diff > 3 && isMovie) score -= 15;
  }

  const pop = typeof candidate?.popularity === 'number' ? candidate.popularity : 0;
  score += Math.min(10, Math.log10(pop + 1) * 3);

  return score;
}

async function resolveViaImdbFallback(
  imdbId: string,
  preferMovie: boolean,
  strictMediaType = false
): Promise<TmdbTargetMatch | null> {
  const cacheKey = `mal:imdb:fallback:v2:${imdbId}:${preferMovie ? 'M' : 'S'}:${strictMediaType ? '1' : '0'}`;
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      if (cached === 'NONE') return null;
      return JSON.parse(cached) as TmdbTargetMatch;
    }
  } catch {}

  let match: TmdbTargetMatch | null = null;
  try {
    const res = await tmdbClient.findByExternalId(imdbId, 'imdb_id');
    const movieHit = res?.movie_results?.[0];
    const tvHit = res?.tv_results?.[0];

    if (preferMovie) {
      if (movieHit?.id) {
        match = {
          tmdbId: String(movieHit.id),
          mediaType: 'MOVIE',
          tmdbSeason: null,
          episodeOffset: null,
          matchedTitle: movieHit.title,
        };
      } else if (!strictMediaType && tvHit?.id) {
        match = {
          tmdbId: String(tvHit.id),
          mediaType: 'SHOW',
          tmdbSeason: null,
          episodeOffset: null,
          matchedTitle: tvHit.name,
        };
      }
    } else if (tvHit?.id) {
      match = {
        tmdbId: String(tvHit.id),
        mediaType: 'SHOW',
        tmdbSeason: null,
        episodeOffset: null,
        matchedTitle: tvHit.name,
      };
    } else if (!strictMediaType && movieHit?.id) {
      match = {
        tmdbId: String(movieHit.id),
        mediaType: 'MOVIE',
        tmdbSeason: null,
        episodeOffset: null,
        matchedTitle: movieHit.title,
      };
    }

    try {
      await redis.set(
        cacheKey,
        match ? JSON.stringify(match) : 'NONE',
        'EX',
        FALLBACK_CACHE_TTL_SECONDS
      );
    } catch {}
  } catch (err) {
    logger.warn('TMDB findByExternalId failed', {
      imdbId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return match;
}

async function resolveViaTmdbSearch(node: MalAnimeNode): Promise<TmdbTargetMatch | null> {
  const cacheKey = `mal:tmdb:fallback:v2:${node.id}`;
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      if (cached === 'NONE') return null;
      return JSON.parse(cached) as TmdbTargetMatch;
    }
  } catch {}

  const isMovie = node.media_type === 'movie';
  const rawQueries = [
    node.alternative_titles?.en,
    node.title,
    stripSeasonSuffix(node.alternative_titles?.en || '', isMovie),
    stripSeasonSuffix(node.title, isMovie),
  ].filter((q): q is string => typeof q === 'string' && q.trim().length > 1);

  const uniqueQueries = Array.from(new Set(rawQueries.map(q => q.trim()))).slice(0, 3);
  const allTitles = [node.alternative_titles?.en, node.title].filter(
    (t): t is string => typeof t === 'string' && t.trim().length > 0
  );
  const malYear = extractYear(node.start_date);

  let bestCandidate: any = null;
  let bestScore = -Infinity;

  for (const query of uniqueQueries) {
    try {
      const searchRes = isMovie
        ? await tmdbClient.searchMovies(query, 1)
        : await tmdbClient.searchShows(query, 1);
      const results: any[] = Array.isArray(searchRes?.results) ? searchRes.results.slice(0, 8) : [];

      for (const candidate of results) {
        const s = scoreTmdbCandidate(candidate, allTitles, malYear, isMovie);
        if (s > bestScore) {
          bestScore = s;
          bestCandidate = candidate;
        }
      }

      if (bestScore >= 85) break;
    } catch (err) {
      logger.warn('TMDB search fallback failed for MAL item', {
        malId: node.id,
        query,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const minThreshold = isMovie ? 45 : 42;
  const match: TmdbTargetMatch | null =
    bestCandidate?.id && bestScore >= minThreshold
      ? {
          tmdbId: String(bestCandidate.id),
          mediaType: isMovie ? 'MOVIE' : 'SHOW',
          tmdbSeason: null,
          episodeOffset: null,
          matchedTitle: bestCandidate.title || bestCandidate.name,
        }
      : null;

  try {
    await redis.set(
      cacheKey,
      match ? JSON.stringify(match) : 'NONE',
      'EX',
      FALLBACK_CACHE_TTL_SECONDS
    );
  } catch {}

  return match;
}

export function mapMalStatusToWatchStatus(malStatus: string): WatchStatus {
  switch (malStatus) {
    case 'watching':
      return 'WATCHING';
    case 'completed':
      return 'COMPLETED';
    case 'on_hold':
      return 'ON_HOLD';
    case 'dropped':
      return 'DROPPED';
    case 'plan_to_watch':
    default:
      return 'PLAN_TO_WATCH';
  }
}

export function sanitizeMalTags(rawTags?: string[]): string[] {
  if (!Array.isArray(rawTags)) return [];
  return Array.from(
    new Set(
      rawTags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map(t => t.trim().toLowerCase().slice(0, 30))
    )
  ).slice(0, 15);
}

function mergeTags(existingTags: string[], incomingTags: string[]): string[] {
  return Array.from(new Set([...(existingTags || []), ...(incomingTags || [])])).slice(0, 15);
}

function sanitizeNotes(rawComments: Array<string | undefined | null>): string | null {
  const unique = Array.from(
    new Set(
      rawComments
        .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        .map(c => c.trim())
    )
  );
  if (unique.length === 0) return null;
  return unique.join('\n\n').slice(0, 5000);
}

interface ResolvedMalEntry {
  item: MalAnimeListItem;
  match: TmdbTargetMatch;
}

function pickMergedShowStatus(
  entries: ResolvedMalEntry[],
  totalWatchedEpisodes: number
): WatchStatus {
  const hasWatching = entries.some(
    e => e.item.list_status.status === 'watching' || e.item.list_status.is_rewatching === true
  );
  if (hasWatching) return 'WATCHING';

  if (entries.some(e => e.item.list_status.status === 'on_hold')) {
    return 'ON_HOLD';
  }

  const hasCompleted = entries.some(e => e.item.list_status.status === 'completed');
  const hasPlanToWatch = entries.some(e => e.item.list_status.status === 'plan_to_watch');

  // If user already watched prior seasons and queued the next season, keep it WATCHING so episode progress remains visible.
  if (hasCompleted && hasPlanToWatch) {
    return 'WATCHING';
  }

  if (hasPlanToWatch) {
    return totalWatchedEpisodes > 0 ? 'WATCHING' : 'PLAN_TO_WATCH';
  }

  if (hasCompleted) {
    return 'COMPLETED';
  }

  return 'DROPPED';
}

function pickMergedMovieStatus(entries: ResolvedMalEntry[]): WatchStatus {
  const statuses = entries.map(e =>
    e.item.list_status.is_rewatching ? 'watching' : e.item.list_status.status
  );
  if (statuses.includes('watching')) return 'WATCHING';
  if (statuses.includes('on_hold')) return 'ON_HOLD';
  if (statuses.includes('plan_to_watch')) return 'PLAN_TO_WATCH';
  if (statuses.includes('completed')) return 'COMPLETED';
  return 'DROPPED';
}

function pickLatestValidRating(entries: ResolvedMalEntry[]): number | null {
  const rated = entries
    .filter(e => {
      const score = e.item.list_status.score;
      return typeof score === 'number' && score >= 1 && score <= 10;
    })
    .sort((a, b) => {
      const ta = a.item.list_status.updated_at ? Date.parse(a.item.list_status.updated_at) : 0;
      const tb = b.item.list_status.updated_at ? Date.parse(b.item.list_status.updated_at) : 0;
      return tb - ta;
    });

  return rated.length > 0 ? Math.round(rated[0].item.list_status.score) : null;
}

function getCanonicalTitleRank(entry: ResolvedMalEntry): number {
  const season = entry.match.tmdbSeason;
  if (typeof season === 'number' && season >= 1) {
    return season;
  }
  const mediaType = entry.item.node.media_type;
  if (season === null && mediaType !== 'special' && mediaType !== 'ova') {
    return 1_000_000;
  }
  return 2_000_000;
}

function pickCanonicalTitle(entries: ResolvedMalEntry[]): string {
  const sorted = [...entries].sort((a, b) => {
    const rankDiff = getCanonicalTitleRank(a) - getCanonicalTitleRank(b);
    if (rankDiff !== 0) return rankDiff;

    const yearA = a.item.node.start_date || '9999';
    const yearB = b.item.node.start_date || '9999';
    return yearA.localeCompare(yearB);
  });

  const best = sorted[0];
  return (
    best.match.matchedTitle || best.item.node.alternative_titles?.en?.trim() || best.item.node.title
  );
}

function isSideSpecialEntry(entry: ResolvedMalEntry): boolean {
  const mType = entry.item.node.media_type;
  return (
    entry.match.tmdbSeason === 0 ||
    ((mType === 'special' || mType === 'ova') &&
      entry.match.tmdbSeason === null &&
      (entry.match.episodeOffset ?? 0) === 0)
  );
}

/**
 * Group resolved MAL entries by TMDB ID + media type, merging multi-season anime into a single Show entry.
 */
export function aggregateMalEntriesByTmdbTarget(
  resolved: ResolvedMalEntry[]
): AggregatedTargetEntry[] {
  const groups = new Map<string, ResolvedMalEntry[]>();

  for (const entry of resolved) {
    const key = `${entry.match.mediaType}:${entry.match.tmdbId}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(entry);
    else groups.set(key, [entry]);
  }

  const aggregated: AggregatedTargetEntry[] = [];

  for (const entries of groups.values()) {
    const { mediaType, tmdbId } = entries[0].match;

    const mainEntries = entries.filter(e => !isSideSpecialEntry(e));
    const hasMainEntries = mainEntries.length > 0;
    const statusSourceEntries = hasMainEntries ? mainEntries : entries;

    const watchedEpisodes = entries.reduce((sum, e) => {
      if (hasMainEntries && isSideSpecialEntry(e)) {
        return sum;
      }

      const watched = Math.max(0, Math.floor(e.item.list_status.num_episodes_watched || 0));
      return sum + watched;
    }, 0);

    const status =
      mediaType === 'MOVIE'
        ? pickMergedMovieStatus(entries)
        : pickMergedShowStatus(statusSourceEntries, watchedEpisodes);

    const isActivelyWatching = statusSourceEntries.some(
      e => e.item.list_status.status === 'watching' || e.item.list_status.is_rewatching === true
    );

    const rating = pickLatestValidRating(entries);
    const rewatchCount = Math.min(
      999,
      entries.reduce(
        (max, e) => Math.max(max, Math.max(0, e.item.list_status.num_times_rewatched ?? 0)),
        0
      )
    );
    const tags = entries.reduce<string[]>(
      (acc, e) => mergeTags(acc, sanitizeMalTags(e.item.list_status.tags)),
      []
    );
    const notes = sanitizeNotes(entries.map(e => e.item.list_status.comments));

    aggregated.push({
      tmdbId,
      mediaType,
      fallbackTitle: pickCanonicalTitle(entries),
      status,
      rating,
      currentEpisode: mediaType === 'MOVIE' ? 0 : watchedEpisodes,
      rewatchCount,
      tags,
      notes,
      malIds: entries.map(e => e.item.node.id),
      isActivelyWatching,
    });
  }

  return aggregated;
}

function sameStringArray(a: string[] | undefined, b: string[] | undefined): boolean {
  const arrA = a ?? [];
  const arrB = b ?? [];
  if (arrA.length !== arrB.length) return false;
  return arrA.every((val, idx) => val === arrB[idx]);
}

function resolveSmartStatus(
  existingStatus: WatchStatus,
  incomingStatus: WatchStatus,
  existingEpisodes: number,
  incomingEpisodes: number,
  isMovie: boolean
): WatchStatus {
  if (existingStatus === incomingStatus) return existingStatus;

  if (
    (existingStatus === 'PLAN_TO_WATCH' || existingStatus === 'NOT_WATCHING') &&
    incomingStatus !== 'PLAN_TO_WATCH' &&
    incomingStatus !== 'NOT_WATCHING'
  ) {
    return incomingStatus;
  }

  if (
    (existingStatus === 'WATCHING' || existingStatus === 'ON_HOLD') &&
    incomingStatus === 'COMPLETED' &&
    (isMovie || incomingEpisodes >= existingEpisodes)
  ) {
    return 'COMPLETED';
  }

  if (existingStatus === 'ON_HOLD' && incomingStatus === 'WATCHING') {
    return 'WATCHING';
  }

  if (
    existingStatus === 'COMPLETED' &&
    incomingStatus === 'WATCHING' &&
    !isMovie &&
    incomingEpisodes > existingEpisodes
  ) {
    return 'WATCHING';
  }

  return existingStatus;
}

export function computeMovieUpsertData(
  existing: Movie | undefined,
  incoming: AggregatedTargetEntry,
  meta: { name?: string; image?: string | null; releaseDate?: string | null },
  mode: MalSyncMode
): { action: 'added' | 'updated' | 'unchanged'; data?: Omit<Movie, 'id' | 'userId'> } {
  const resolvedName = meta.name || existing?.name || incoming.fallbackTitle;
  const resolvedImage = existing?.image ?? meta.image ?? null;
  const resolvedReleaseDate = existing?.release_date ?? meta.releaseDate ?? null;

  if (!existing) {
    return {
      action: 'added',
      data: {
        name: resolvedName,
        status: incoming.status,
        rating: incoming.rating,
        image: resolvedImage,
        release_date: resolvedReleaseDate,
        notes: incoming.notes,
        tags: incoming.tags,
        rewatch_count: incoming.rewatchCount,
      },
    };
  }

  if (mode === 'add_missing') {
    return { action: 'unchanged' };
  }

  const nextData: Omit<Movie, 'id' | 'userId'> =
    mode === 'overwrite'
      ? {
          name: meta.name || existing.name,
          status: incoming.status,
          rating: incoming.rating,
          image: meta.image ?? existing.image ?? null,
          release_date: meta.releaseDate ?? existing.release_date ?? null,
          notes: incoming.notes,
          tags: incoming.tags,
          rewatch_count: incoming.rewatchCount,
        }
      : {
          name: existing.name || resolvedName,
          status: resolveSmartStatus(existing.status, incoming.status, 0, 0, true),
          rating: existing.rating ?? incoming.rating,
          image: existing.image ?? meta.image ?? null,
          release_date: existing.release_date ?? meta.releaseDate ?? null,
          notes:
            existing.notes && existing.notes.trim().length > 0 ? existing.notes : incoming.notes,
          tags: mergeTags(existing.tags, incoming.tags),
          rewatch_count: Math.max(existing.rewatch_count ?? 0, incoming.rewatchCount),
        };

  const isUnchanged =
    nextData.name === existing.name &&
    nextData.status === existing.status &&
    nextData.rating === existing.rating &&
    nextData.image === existing.image &&
    nextData.release_date === existing.release_date &&
    nextData.notes === existing.notes &&
    nextData.rewatch_count === existing.rewatch_count &&
    sameStringArray(nextData.tags, existing.tags);

  return isUnchanged ? { action: 'unchanged' } : { action: 'updated', data: nextData };
}

export function computeShowUpsertData(
  existing: Show | undefined,
  incoming: AggregatedTargetEntry,
  meta: {
    name?: string;
    image?: string | null;
    releaseDate?: string | null;
    totalEpisodes?: number | null;
  },
  mode: MalSyncMode
): { action: 'added' | 'updated' | 'unchanged'; data?: Omit<Show, 'id' | 'userId'> } {
  const resolvedTotalEpisodes = meta.totalEpisodes ?? existing?.total_episodes ?? null;
  const clampedIncomingEpisodes =
    typeof resolvedTotalEpisodes === 'number' && resolvedTotalEpisodes > 0
      ? Math.min(incoming.currentEpisode, resolvedTotalEpisodes)
      : incoming.currentEpisode;

  // When a show only became WATCHING from queued unaired sequel seasons (not active watching/rewatching),
  // keep it COMPLETED if all aired episodes on TMDB are already watched.
  const effectiveIncomingStatus: WatchStatus =
    incoming.status === 'WATCHING' &&
    !incoming.isActivelyWatching &&
    typeof resolvedTotalEpisodes === 'number' &&
    resolvedTotalEpisodes > 0 &&
    clampedIncomingEpisodes >= resolvedTotalEpisodes
      ? 'COMPLETED'
      : incoming.status;

  const resolvedName = meta.name || existing?.name || incoming.fallbackTitle;

  if (!existing) {
    return {
      action: 'added',
      data: {
        name: resolvedName,
        current_episode: clampedIncomingEpisodes,
        status: effectiveIncomingStatus,
        rating: incoming.rating,
        image: meta.image ?? null,
        release_date: meta.releaseDate ?? null,
        total_episodes: resolvedTotalEpisodes,
        notes: incoming.notes,
        tags: incoming.tags,
        rewatch_count: incoming.rewatchCount,
      },
    };
  }

  if (mode === 'add_missing') {
    return { action: 'unchanged' };
  }

  const nextData: Omit<Show, 'id' | 'userId'> =
    mode === 'overwrite'
      ? {
          name: meta.name || existing.name,
          current_episode: clampedIncomingEpisodes,
          status: effectiveIncomingStatus,
          rating: incoming.rating,
          image: meta.image ?? existing.image ?? null,
          release_date: meta.releaseDate ?? existing.release_date ?? null,
          total_episodes: meta.totalEpisodes ?? existing.total_episodes ?? null,
          notes: incoming.notes,
          tags: incoming.tags,
          rewatch_count: incoming.rewatchCount,
        }
      : {
          name: existing.name || resolvedName,
          current_episode: Math.max(existing.current_episode ?? 0, clampedIncomingEpisodes),
          status: resolveSmartStatus(
            existing.status,
            effectiveIncomingStatus,
            existing.current_episode ?? 0,
            clampedIncomingEpisodes,
            false
          ),
          rating: existing.rating ?? incoming.rating,
          image: existing.image ?? meta.image ?? null,
          release_date: existing.release_date ?? meta.releaseDate ?? null,
          total_episodes: existing.total_episodes ?? meta.totalEpisodes ?? null,
          notes:
            existing.notes && existing.notes.trim().length > 0 ? existing.notes : incoming.notes,
          tags: mergeTags(existing.tags, incoming.tags),
          rewatch_count: Math.max(existing.rewatch_count ?? 0, incoming.rewatchCount),
        };

  const isUnchanged =
    nextData.name === existing.name &&
    nextData.current_episode === existing.current_episode &&
    nextData.status === existing.status &&
    nextData.rating === existing.rating &&
    nextData.image === existing.image &&
    nextData.release_date === existing.release_date &&
    nextData.total_episodes === existing.total_episodes &&
    nextData.notes === existing.notes &&
    nextData.rewatch_count === existing.rewatch_count &&
    sameStringArray(nextData.tags, existing.tags);

  return isUnchanged ? { action: 'unchanged' } : { action: 'updated', data: nextData };
}

/**
 * Sync a public MyAnimeList user's anime list into Animedia's Movie and Show tables.
 */
export async function syncMalToAnimedia(
  userId: string,
  rawUsername: string,
  mode: MalSyncMode = 'smart_merge'
): Promise<MalSyncResult> {
  const { username: malUsername, items: malItems } =
    await malClient.fetchUserAnimeList(rawUsername);
  const fribbIndex = await getFribbMappingIndex();

  const resolvedEntries: ResolvedMalEntry[] = [];
  const unmatched: MalUnmatchedEntry[] = [];
  const needsFallbackSearch: MalAnimeListItem[] = [];
  let skippedNonMedia = 0;

  for (const item of malItems) {
    const mediaType = item.node.media_type?.toLowerCase() || '';
    if (NON_TRACKABLE_MAL_TYPES.has(mediaType)) {
      skippedNonMedia++;
      continue;
    }

    const tuple = fribbIndex.get(item.node.id);
    const isMovieNode = mediaType === 'movie';
    if (tuple && tuple[0] !== null && tuple[1] !== null && !(isMovieNode && tuple[1] === 1)) {
      resolvedEntries.push({
        item,
        match: {
          tmdbId: String(tuple[0]),
          mediaType: tuple[1] === 1 ? 'SHOW' : 'MOVIE',
          tmdbSeason: tuple[2],
          episodeOffset: tuple[3],
        },
      });
      continue;
    }

    needsFallbackSearch.push(item);
  }

  // Cap live fallback searches to keep worst-case sync latency safely within serverless budgets.
  const MAX_FALLBACK_RESOLUTIONS = 150;
  const fallbackTargets = needsFallbackSearch.slice(0, MAX_FALLBACK_RESOLUTIONS);
  const overflowUnmatched = needsFallbackSearch.slice(MAX_FALLBACK_RESOLUTIONS);

  await mapWithConcurrency(fallbackTargets, 6, async item => {
    const tuple = fribbIndex.get(item.node.id);
    const imdbId = tuple?.[4];
    const isMovieNode = item.node.media_type === 'movie';
    let match: TmdbTargetMatch | null = null;

    if (imdbId) {
      match = await resolveViaImdbFallback(imdbId, isMovieNode, isMovieNode);
    }

    if (!match) {
      match = await resolveViaTmdbSearch(item.node);
    }

    if (match) {
      resolvedEntries.push({ item, match });
    } else {
      unmatched.push({
        malId: item.node.id,
        title: item.node.alternative_titles?.en || item.node.title,
        mediaType: item.node.media_type || 'unknown',
        status: item.list_status.status,
      });
    }
  });

  for (const item of overflowUnmatched) {
    unmatched.push({
      malId: item.node.id,
      title: item.node.alternative_titles?.en || item.node.title,
      mediaType: item.node.media_type || 'unknown',
      status: item.list_status.status,
    });
  }

  const aggregatedTargets = aggregateMalEntriesByTmdbTarget(resolvedEntries);

  const [existingMovies, existingShows] = await Promise.all([
    prisma.movie.findMany({ where: { userId } }),
    prisma.show.findMany({ where: { userId } }),
  ]);

  const movieMap = new Map(existingMovies.map(m => [m.id, m]));
  const showMap = new Map(existingShows.map(s => [s.id, s]));

  // Only fetch TMDB details for new targets or existing entries missing cached metadata.
  const targetsNeedingDetails = aggregatedTargets.filter(target => {
    if (target.mediaType === 'MOVIE') {
      const ex = movieMap.get(target.tmdbId);
      if (ex && mode === 'add_missing') return false;
      return !ex || !ex.image || !ex.release_date;
    }
    const ex = showMap.get(target.tmdbId);
    if (ex && mode === 'add_missing') return false;
    return (
      !ex ||
      !ex.image ||
      !ex.release_date ||
      ex.total_episodes === null ||
      target.currentEpisode > ex.total_episodes ||
      (target.status === 'WATCHING' && !target.isActivelyWatching)
    );
  });

  const tmdbMetaMap = new Map<
    string,
    {
      name?: string;
      image?: string | null;
      releaseDate?: string | null;
      totalEpisodes?: number | null;
    }
  >();

  await mapWithConcurrency(targetsNeedingDetails, 8, async target => {
    const key = `${target.mediaType}:${target.tmdbId}`;
    try {
      if (target.mediaType === 'MOVIE') {
        const details = await tmdbClient.getMovieDetails(target.tmdbId);
        tmdbMetaMap.set(key, {
          name: details?.title || undefined,
          image: details?.poster_path || null,
          releaseDate: details?.release_date || null,
        });
      } else {
        const details = await tmdbClient.getShowDetails(target.tmdbId);
        tmdbMetaMap.set(key, {
          name: details?.name || undefined,
          image: details?.poster_path || null,
          releaseDate: details?.first_air_date || null,
          totalEpisodes: CommonMethods.getAiredEpisodeCount(details),
        });
      }
    } catch (err) {
      logger.warn('Failed fetching TMDB details during MAL sync', {
        key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  let added = 0;
  let updated = 0;
  let unchanged = 0;
  const changedSamples: MalChangedSample[] = [];
  const writeOps: Array<() => Promise<unknown>> = [];

  for (const target of aggregatedTargets) {
    const meta = tmdbMetaMap.get(`${target.mediaType}:${target.tmdbId}`) ?? {};

    if (target.mediaType === 'MOVIE') {
      const existing = movieMap.get(target.tmdbId);
      const result = computeMovieUpsertData(existing, target, meta, mode);

      if (result.action === 'unchanged' || !result.data) {
        unchanged++;
        continue;
      }

      if (result.action === 'added') added++;
      else updated++;

      if (changedSamples.length < 15) {
        changedSamples.push({
          id: target.tmdbId,
          mediaType: 'MOVIE',
          name: result.data.name,
          action: result.action,
          status: result.data.status,
        });
      }

      const data = result.data;
      writeOps.push(() =>
        prisma.movie.upsert({
          where: { id_userId: { id: target.tmdbId, userId } },
          update: data,
          create: { id: target.tmdbId, userId, ...data },
        })
      );
    } else {
      const existing = showMap.get(target.tmdbId);
      const result = computeShowUpsertData(existing, target, meta, mode);

      if (result.action === 'unchanged' || !result.data) {
        unchanged++;
        continue;
      }

      if (result.action === 'added') added++;
      else updated++;

      if (changedSamples.length < 15) {
        changedSamples.push({
          id: target.tmdbId,
          mediaType: 'SHOW',
          name: result.data.name,
          action: result.action,
          status: result.data.status,
        });
      }

      const data = result.data;
      writeOps.push(() =>
        prisma.show.upsert({
          where: { id_userId: { id: target.tmdbId, userId } },
          update: data,
          create: { id: target.tmdbId, userId, ...data },
        })
      );
    }
  }

  await mapWithConcurrency(writeOps, 10, op => op());

  const syncedAt = new Date();
  await prisma.user.update({
    where: { id: userId },
    data: {
      malUsername,
      malLastSyncedAt: syncedAt,
    },
  });

  try {
    revalidatePath('/');
    revalidateTag('user-media', 'max');
  } catch {
    // Ignore when executed outside Next.js request context (e.g. unit tests)
  }

  return {
    malUsername,
    syncedAt: syncedAt.toISOString(),
    mode,
    summary: {
      totalMalEntries: malItems.length,
      resolvedTitles: aggregatedTargets.length,
      added,
      updated,
      unchanged,
      skippedNonMedia,
      unmatchedCount: unmatched.length,
    },
    unmatched: unmatched.slice(0, 50),
    changedSamples,
  };
}
