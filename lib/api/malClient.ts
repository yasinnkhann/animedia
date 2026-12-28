import logger from '../logger';

const MAL_API_BASE_URL = 'https://api.myanimelist.net/v2';
const MAL_LIST_FIELDS =
  'list_status{status,score,num_episodes_watched,is_rewatching,num_times_rewatched,tags,comments,updated_at},media_type,num_episodes,alternative_titles,start_date';
const MAX_MAL_PAGES = 15;
const REQUEST_TIMEOUT_MS = 15000;

export type MalWatchStatus = 'watching' | 'completed' | 'on_hold' | 'dropped' | 'plan_to_watch';

export type MalMediaType =
  | 'tv'
  | 'ova'
  | 'movie'
  | 'special'
  | 'ona'
  | 'music'
  | 'cm'
  | 'pv'
  | 'tv_special'
  | 'unknown'
  | string;

export interface MalListStatus {
  status: MalWatchStatus;
  score: number;
  num_episodes_watched: number;
  is_rewatching?: boolean;
  num_times_rewatched?: number;
  tags?: string[];
  comments?: string;
  updated_at?: string;
}

export interface MalAnimeNode {
  id: number;
  title: string;
  main_picture?: {
    medium?: string;
    large?: string;
  };
  media_type?: MalMediaType;
  num_episodes?: number;
  alternative_titles?: {
    synonyms?: string[];
    en?: string;
    ja?: string;
  };
  start_date?: string;
}

export interface MalAnimeListItem {
  node: MalAnimeNode;
  list_status: MalListStatus;
}

interface MalListPageResponse {
  data: MalAnimeListItem[];
  paging?: {
    next?: string;
  };
}

export class MalApiError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'MalApiError';
    this.statusCode = statusCode;
  }
}

const MAL_USERNAME_REGEX = /^[a-zA-Z0-9_-]{2,32}$/;

/** Normalize a MAL username (supports pasting a profile URL or plain username). */
export function normalizeMalUsername(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  const profileMatch = trimmed.match(/myanimelist\.net\/(?:profile|animelist)\/([^/?#]+)/i);
  if (profileMatch?.[1]) {
    return profileMatch[1].trim();
  }

  return trimmed.replace(/^@/, '');
}

export function isValidMalUsername(username: string): boolean {
  return MAL_USERNAME_REGEX.test(username);
}

/**
 * Client for MyAnimeList API v2 public user anime lists.
 */
export class MALClient {
  private getClientId(): string {
    const clientId = process.env.MAL_CLIENT_ID;
    if (!clientId) {
      throw new MalApiError(
        'MAL integration is not configured on the server (missing MAL_CLIENT_ID).',
        500
      );
    }
    return clientId;
  }

  private async request<T>(url: string, usernameForError: string): Promise<T> {
    const clientId = this.getClientId();

    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          'X-MAL-CLIENT-ID': clientId,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      logger.error('MAL API request failed', {
        url,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new MalApiError('Could not reach MyAnimeList API. Please try again.', 502);
    }

    if (!res.ok) {
      if (res.status === 404) {
        throw new MalApiError(`MyAnimeList user "${usernameForError}" was not found.`, 404);
      }
      if (res.status === 401 || res.status === 403) {
        throw new MalApiError(
          `Cannot access "${usernameForError}" on MyAnimeList. Ensure your anime list privacy is set to Public on MAL.`,
          403
        );
      }
      if (res.status === 429) {
        throw new MalApiError(
          'MyAnimeList rate limit reached. Please wait a moment and try again.',
          429
        );
      }
      throw new MalApiError(`MyAnimeList API returned error ${res.status}.`, 502);
    }

    return (await res.json()) as T;
  }

  /**
   * Verify a MAL username exists and has a publicly readable anime list.
   */
  async verifyPublicUser(rawUsername: string): Promise<string> {
    const username = normalizeMalUsername(rawUsername);
    if (!isValidMalUsername(username)) {
      throw new MalApiError(
        'Invalid MyAnimeList username. Use 2–32 letters, numbers, underscores, or hyphens.',
        400
      );
    }

    const url = `${MAL_API_BASE_URL}/users/${encodeURIComponent(username)}/animelist?limit=1&nsfw=true`;
    await this.request<MalListPageResponse>(url, username);
    return username;
  }

  /**
   * Fetch all anime list items for a public MAL user (handles pagination).
   */
  async fetchUserAnimeList(rawUsername: string): Promise<{
    username: string;
    items: MalAnimeListItem[];
  }> {
    const username = normalizeMalUsername(rawUsername);
    if (!isValidMalUsername(username)) {
      throw new MalApiError(
        'Invalid MyAnimeList username. Use 2–32 letters, numbers, underscores, or hyphens.',
        400
      );
    }

    const allItems: MalAnimeListItem[] = [];
    let nextUrl: string | undefined =
      `${MAL_API_BASE_URL}/users/${encodeURIComponent(username)}/animelist?limit=1000&nsfw=true&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`;

    for (let page = 0; page < MAX_MAL_PAGES && nextUrl; page++) {
      const payload: MalListPageResponse = await this.request<MalListPageResponse>(
        nextUrl,
        username
      );
      if (Array.isArray(payload.data)) {
        allItems.push(...payload.data);
      }
      nextUrl = payload.paging?.next;
    }

    return { username, items: allItems };
  }
}

export const malClient = new MALClient();
