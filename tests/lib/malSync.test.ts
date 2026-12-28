import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Movie, Show } from '@prisma/client';

const {
  mockPrismaMovie,
  mockPrismaShow,
  mockPrismaUser,
  mockRedisGet,
  mockRedisSet,
  mockTmdb,
  mockRevalidatePath,
  mockRevalidateTag,
} = vi.hoisted(() => ({
  mockPrismaMovie: {
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  mockPrismaShow: {
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  mockPrismaUser: {
    update: vi.fn(),
  },
  mockRedisGet: vi.fn(),
  mockRedisSet: vi.fn(),
  mockTmdb: {
    getMovieDetails: vi.fn(),
    getShowDetails: vi.fn(),
    searchMovies: vi.fn(),
    searchShows: vi.fn(),
    findByExternalId: vi.fn(),
  },
  mockRevalidatePath: vi.fn(),
  mockRevalidateTag: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    movie: mockPrismaMovie,
    show: mockPrismaShow,
    user: mockPrismaUser,
  },
}));

vi.mock('@/lib/redis', () => ({
  redis: {
    get: (...args: any[]) => mockRedisGet(...args),
    set: (...args: any[]) => mockRedisSet(...args),
  },
}));

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    tmdbClient: mockTmdb,
  };
});

vi.mock('next/cache', () => ({
  revalidatePath: (...args: any[]) => mockRevalidatePath(...args),
  revalidateTag: (...args: any[]) => mockRevalidateTag(...args),
  unstable_cache: (fn: (...args: any[]) => any) => fn,
}));

import {
  normalizeMalUsername,
  isValidMalUsername,
  malClient,
  MalApiError,
} from '@/lib/api/malClient';
import {
  aggregateMalEntriesByTmdbTarget,
  computeMovieUpsertData,
  computeShowUpsertData,
  syncMalToAnimedia,
  clearMalMappingCacheForTests,
} from '@/lib/services/malSync';

describe('MAL Client helpers & pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MAL_CLIENT_ID = 'test-mal-client-id';
  });

  it('normalizes usernames from profile/animelist URLs and @mentions', () => {
    expect(normalizeMalUsername('yasinnkhann')).toBe('yasinnkhann');
    expect(normalizeMalUsername('@yasinnkhann')).toBe('yasinnkhann');
    expect(normalizeMalUsername('https://myanimelist.net/profile/yasinnkhann')).toBe('yasinnkhann');
    expect(normalizeMalUsername('https://myanimelist.net/animelist/yasinnkhann?status=2')).toBe(
      'yasinnkhann'
    );
  });

  it('validates MAL username formats', () => {
    expect(isValidMalUsername('yasinnkhann')).toBe(true);
    expect(isValidMalUsername('user_name-01')).toBe(true);
    expect(isValidMalUsername('a')).toBe(false);
    expect(isValidMalUsername('bad user!')).toBe(false);
  });

  it('throws clear MalApiError on 403 private list or 404 user not found', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('{}', { status: 403 }))
      .mockResolvedValueOnce(new Response('{}', { status: 404 }));

    await expect(malClient.verifyPublicUser('privateUser')).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(malClient.verifyPublicUser('missingUser')).rejects.toBeInstanceOf(MalApiError);
    fetchSpy.mockRestore();
  });

  it('paginates through MAL animelist pages', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                node: { id: 1, title: 'Show A' },
                list_status: { status: 'completed', score: 9, num_episodes_watched: 26 },
              },
            ],
            paging: {
              next: 'https://api.myanimelist.net/v2/users/yasinnkhann/animelist?offset=1000',
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                node: { id: 2, title: 'Show B' },
                list_status: { status: 'watching', score: 0, num_episodes_watched: 3 },
              },
            ],
            paging: {},
          }),
          { status: 200 }
        )
      );

    const res = await malClient.fetchUserAnimeList('yasinnkhann');
    expect(res.username).toBe('yasinnkhann');
    expect(res.items).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    fetchSpy.mockRestore();
  });
});

describe('MAL multi-season aggregation & conflict merging', () => {
  it('merges multiple MAL seasons mapped to one TMDB show', () => {
    const aggregated = aggregateMalEntriesByTmdbTarget([
      {
        item: {
          node: { id: 16498, title: 'Attack on Titan', media_type: 'tv', start_date: '2013-04-07' },
          list_status: {
            status: 'completed',
            score: 8,
            num_episodes_watched: 25,
            num_times_rewatched: 1,
            tags: ['Action', 'Fav'],
            comments: 'Great start',
            updated_at: '2024-01-01T00:00:00Z',
          },
        },
        match: { tmdbId: '1429', mediaType: 'SHOW', tmdbSeason: 1, episodeOffset: null },
      },
      {
        item: {
          node: {
            id: 25777,
            title: 'Attack on Titan Season 2',
            media_type: 'tv',
            start_date: '2017-04-01',
          },
          list_status: {
            status: 'watching',
            score: 9,
            num_episodes_watched: 6,
            num_times_rewatched: 0,
            tags: ['fav', 'dark'],
            comments: 'Watching now',
            updated_at: '2025-02-01T00:00:00Z',
          },
        },
        match: { tmdbId: '1429', mediaType: 'SHOW', tmdbSeason: 2, episodeOffset: null },
      },
      {
        item: {
          node: {
            id: 19285,
            title: 'Attack on Titan OVA',
            media_type: 'ova',
            start_date: '2013-12-09',
          },
          list_status: {
            status: 'completed',
            score: 7,
            num_episodes_watched: 3,
            updated_at: '2023-01-01T00:00:00Z',
          },
        },
        match: { tmdbId: '1429', mediaType: 'SHOW', tmdbSeason: 0, episodeOffset: null },
      },
    ]);

    expect(aggregated).toHaveLength(1);
    expect(aggregated[0]).toMatchObject({
      tmdbId: '1429',
      mediaType: 'SHOW',
      fallbackTitle: 'Attack on Titan',
      status: 'WATCHING',
      currentEpisode: 31, // 25 + 6, excluding Season 0 OVA
      rating: 9, // most recently updated non-zero score
      rewatchCount: 1,
      tags: ['action', 'fav', 'dark'],
    });
    expect(aggregated[0].notes).toContain('Great start');
    expect(aggregated[0].notes).toContain('Watching now');
  });

  it('keeps WATCHING when prior season is COMPLETED and next season is PLAN_TO_WATCH', () => {
    const aggregated = aggregateMalEntriesByTmdbTarget([
      {
        item: {
          node: { id: 100, title: 'Show S1', media_type: 'tv' },
          list_status: { status: 'completed', score: 8, num_episodes_watched: 12 },
        },
        match: { tmdbId: '999', mediaType: 'SHOW', tmdbSeason: 1, episodeOffset: null },
      },
      {
        item: {
          node: { id: 101, title: 'Show S2', media_type: 'tv' },
          list_status: { status: 'plan_to_watch', score: 0, num_episodes_watched: 0 },
        },
        match: { tmdbId: '999', mediaType: 'SHOW', tmdbSeason: 2, episodeOffset: null },
      },
    ]);

    expect(aggregated[0].status).toBe('WATCHING');
    expect(aggregated[0].currentEpisode).toBe(12);
  });

  it('handles smart_merge, overwrite, and add_missing cleanly for existing shows', () => {
    const existing: Show = {
      id: '1429',
      name: 'Attack on Titan',
      current_episode: 10,
      status: 'WATCHING',
      rating: 10,
      image: '/aot.jpg',
      release_date: '2013-04-07',
      total_episodes: 89,
      notes: 'My local note',
      tags: ['local-tag'],
      rewatch_count: 0,
      userId: 'user-1',
    };

    const incoming = {
      tmdbId: '1429',
      mediaType: 'SHOW' as const,
      fallbackTitle: 'Attack on Titan',
      status: 'COMPLETED' as const,
      rating: 8,
      currentEpisode: 89,
      rewatchCount: 1,
      tags: ['action'],
      notes: 'MAL comment',
      malIds: [16498],
    };

    const smart = computeShowUpsertData(existing, incoming, {}, 'smart_merge');
    expect(smart.action).toBe('updated');
    expect(smart.data?.status).toBe('COMPLETED');
    expect(smart.data?.current_episode).toBe(89);
    expect(smart.data?.rating).toBe(10); // preserved user rating
    expect(smart.data?.notes).toBe('My local note'); // preserved local note
    expect(smart.data?.tags).toEqual(['local-tag', 'action']); // merged tags
    expect(smart.data?.rewatch_count).toBe(1);

    const overwritten = computeShowUpsertData(existing, incoming, {}, 'overwrite');
    expect(overwritten.action).toBe('updated');
    expect(overwritten.data?.rating).toBe(8);
    expect(overwritten.data?.notes).toBe('MAL comment');
    expect(overwritten.data?.tags).toEqual(['action']);

    const addOnly = computeShowUpsertData(existing, incoming, {}, 'add_missing');
    expect(addOnly.action).toBe('unchanged');
  });

  it('skips unchanged existing movie on smart_merge', () => {
    const existingMovie: Movie = {
      id: '372058',
      name: 'Your Name.',
      status: 'COMPLETED',
      rating: 9,
      image: '/yourname.jpg',
      release_date: '2016-08-26',
      notes: null,
      tags: ['romance'],
      rewatch_count: 0,
      userId: 'user-1',
    };

    const res = computeMovieUpsertData(
      existingMovie,
      {
        tmdbId: '372058',
        mediaType: 'MOVIE',
        fallbackTitle: 'Your Name.',
        status: 'COMPLETED',
        rating: 9,
        currentEpisode: 0,
        rewatchCount: 0,
        tags: ['romance'],
        notes: null,
        malIds: [32281],
      },
      {},
      'smart_merge'
    );

    expect(res.action).toBe('unchanged');
  });
});

describe('syncMalToAnimedia end-to-end', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearMalMappingCacheForTests();
    process.env.MAL_CLIENT_ID = 'test-mal-client-id';
    mockRedisGet.mockResolvedValue(null);
    mockRedisSet.mockResolvedValue('OK');
    mockPrismaMovie.findMany.mockResolvedValue([]);
    mockPrismaShow.findMany.mockResolvedValue([]);
    mockPrismaMovie.upsert.mockResolvedValue({});
    mockPrismaShow.upsert.mockResolvedValue({});
    mockPrismaUser.update.mockResolvedValue({});
  });

  it('syncs Fribb-mapped movies/shows, falls back to TMDB search, skips music, and reports unmatched', async () => {
    const fribbPayload = [
      { mal_id: 52991, type: 'TV', themoviedb_id: { tv: 209867 }, season: { tmdb: 1 } },
      { mal_id: 32281, type: 'MOVIE', themoviedb_id: { movie: [372058] } },
    ];

    const malPayload = {
      data: [
        {
          node: { id: 52991, title: 'Sousou no Frieren', media_type: 'tv', num_episodes: 28 },
          list_status: { status: 'completed', score: 10, num_episodes_watched: 28 },
        },
        {
          node: { id: 32281, title: 'Kimi no Na wa.', media_type: 'movie', num_episodes: 1 },
          list_status: { status: 'completed', score: 9, num_episodes_watched: 1 },
        },
        {
          node: {
            id: 999991,
            title: 'Fallback Show',
            alternative_titles: { en: 'Fallback Show' },
            media_type: 'tv',
            start_date: '2024-01-05',
          },
          list_status: { status: 'watching', score: 8, num_episodes_watched: 4 },
        },
        {
          node: { id: 999992, title: 'Music Clip', media_type: 'music', num_episodes: 1 },
          list_status: { status: 'completed', score: 0, num_episodes_watched: 1 },
        },
        {
          node: { id: 999993, title: 'Completely Obscure OVA', media_type: 'ova', num_episodes: 1 },
          list_status: { status: 'plan_to_watch', score: 0, num_episodes_watched: 0 },
        },
      ],
      paging: {},
    };

    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('api.myanimelist.net')) {
        return new Response(JSON.stringify(malPayload), { status: 200 });
      }
      if (url.includes('anime-list-mini.json')) {
        return new Response(JSON.stringify(fribbPayload), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    mockTmdb.searchShows
      .mockResolvedValueOnce({
        results: [
          {
            id: 55555,
            name: 'Fallback Show',
            first_air_date: '2024-01-06',
            genre_ids: [16],
            popularity: 50,
          },
        ],
      })
      .mockResolvedValue({ results: [] });

    mockTmdb.getShowDetails.mockImplementation(async (id: string) => ({
      id: Number(id),
      name: id === '209867' ? "Frieren: Beyond Journey's End" : 'Fallback Show',
      poster_path: '/poster.jpg',
      first_air_date: '2023-09-29',
      number_of_episodes: id === '209867' ? 28 : 12,
      seasons: [],
    }));
    mockTmdb.getMovieDetails.mockResolvedValue({
      id: 372058,
      title: 'Your Name.',
      poster_path: '/yourname.jpg',
      release_date: '2016-08-26',
    });

    const result = await syncMalToAnimedia('user-1', 'yasinnkhann', 'smart_merge');

    expect(result.malUsername).toBe('yasinnkhann');
    expect(result.summary).toEqual({
      totalMalEntries: 5,
      resolvedTitles: 3,
      added: 3,
      updated: 0,
      unchanged: 0,
      skippedNonMedia: 1,
      unmatchedCount: 1,
    });
    expect(result.unmatched).toHaveLength(1);
    expect(result.unmatched[0].title).toBe('Completely Obscure OVA');
    expect(mockPrismaShow.upsert).toHaveBeenCalledTimes(2);
    expect(mockPrismaMovie.upsert).toHaveBeenCalledTimes(1);
    expect(mockPrismaUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({ malUsername: 'yasinnkhann' }),
      })
    );

    fetchSpy.mockRestore();
  });

  it('keeps main show COMPLETED when Season 0 OVA or unaired sequel is PLAN_TO_WATCH and all aired eps are watched', () => {
    const withSideOva = aggregateMalEntriesByTmdbTarget([
      {
        item: {
          node: { id: 30, title: 'Neon Genesis Evangelion', media_type: 'tv' },
          list_status: { status: 'completed', score: 8, num_episodes_watched: 26 },
        },
        match: { tmdbId: '890', mediaType: 'SHOW', tmdbSeason: 1, episodeOffset: null },
      },
      {
        item: {
          node: { id: 999, title: 'NGE Special', media_type: 'ova' },
          list_status: { status: 'plan_to_watch', score: 0, num_episodes_watched: 0 },
        },
        match: { tmdbId: '890', mediaType: 'SHOW', tmdbSeason: 0, episodeOffset: null },
      },
    ]);

    expect(withSideOva[0].status).toBe('COMPLETED');
    expect(withSideOva[0].currentEpisode).toBe(26);

    const existing: Show = {
      id: '105248',
      name: 'Cyberpunk: Edgerunners',
      current_episode: 10,
      status: 'WATCHING',
      rating: 9,
      image: '/cp.jpg',
      release_date: '2022-09-13',
      total_episodes: 10,
      notes: null,
      tags: [],
      rewatch_count: 0,
      userId: 'user-1',
    };

    const completedUnairedSequel = computeShowUpsertData(
      existing,
      {
        tmdbId: '105248',
        mediaType: 'SHOW',
        fallbackTitle: 'Cyberpunk: Edgerunners',
        status: 'WATCHING',
        rating: 9,
        currentEpisode: 10,
        rewatchCount: 0,
        tags: [],
        notes: null,
        malIds: [42310, 61990],
        isActivelyWatching: false,
      },
      { totalEpisodes: 10 },
      'smart_merge'
    );

    expect(completedUnairedSequel.action).toBe('updated');
    expect(completedUnairedSequel.data?.status).toBe('COMPLETED');
  });

  it('routes Fribb MOVIE entries via IMDb/TMDB movie search instead of flipping completed shows to WATCHING', async () => {
    mockPrismaShow.findMany.mockResolvedValue([
      {
        id: '890',
        name: 'Neon Genesis Evangelion',
        current_episode: 26,
        status: 'WATCHING',
        rating: 8,
        image: '/nge.jpg',
        release_date: '1995-10-04',
        total_episodes: 26,
        notes: null,
        tags: [],
        rewatch_count: 0,
        userId: 'user-1',
      } satisfies Show,
    ]);

    const fribbPayload = [
      { mal_id: 30, type: 'TV', themoviedb_id: { tv: 890 }, season: { tmdb: 1 } },
      {
        mal_id: 2759,
        type: 'MOVIE',
        themoviedb_id: { tv: 890 },
        imdb_id: ['tt0923811'],
        season: { tmdb: 0 },
      },
      {
        mal_id: 52742,
        type: 'MOVIE',
        themoviedb_id: { tv: 60863 },
        imdb_id: ['tt3398540'],
        season: { tmdb: 0 },
      },
    ];

    const malPayload = {
      data: [
        {
          node: { id: 30, title: 'Shinseiki Evangelion', media_type: 'tv', num_episodes: 26 },
          list_status: { status: 'completed', score: 8, num_episodes_watched: 26 },
        },
        {
          node: {
            id: 2759,
            title: 'Evangelion Movie 1: Jo',
            alternative_titles: { en: 'Evangelion: 1.0 You Are (Not) Alone' },
            media_type: 'movie',
            num_episodes: 1,
            start_date: '2007-09-01',
          },
          list_status: { status: 'plan_to_watch', score: 0, num_episodes_watched: 0 },
        },
        {
          node: {
            id: 52742,
            title: 'Haikyuu!! Movie: Gomisuteba no Kessen',
            alternative_titles: { en: 'Haikyu!! Movie: The Dumpster Battle' },
            media_type: 'movie',
            num_episodes: 1,
            start_date: '2024-02-16',
          },
          list_status: { status: 'plan_to_watch', score: 0, num_episodes_watched: 0 },
        },
      ],
      paging: {},
    };

    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('api.myanimelist.net')) {
        return new Response(JSON.stringify(malPayload), { status: 200 });
      }
      if (url.includes('anime-list-mini.json')) {
        return new Response(JSON.stringify(fribbPayload), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    mockTmdb.findByExternalId.mockImplementation(async (imdbId: string) => {
      if (imdbId === 'tt0923811') {
        return {
          movie_results: [{ id: 15137, title: 'Evangelion: 1.0 You Are (Not) Alone' }],
          tv_results: [],
        };
      }
      // Haikyuu movie carries TV show IMDb ID in Fribb
      return {
        movie_results: [],
        tv_results: [{ id: 60863, name: 'Haikyu!!' }],
      };
    });

    mockTmdb.searchMovies.mockResolvedValue({
      results: [
        {
          id: 1012201,
          title: 'HAIKYU!! The Dumpster Battle',
          release_date: '2024-02-16',
          genre_ids: [16],
          popularity: 80,
        },
      ],
    });

    mockTmdb.getShowDetails.mockResolvedValue({
      id: 890,
      name: 'Neon Genesis Evangelion',
      poster_path: '/nge.jpg',
      first_air_date: '1995-10-04',
      number_of_episodes: 26,
      seasons: [],
    });

    mockTmdb.getMovieDetails.mockImplementation(async (id: string) => ({
      id: Number(id),
      title:
        id === '15137' ? 'Evangelion: 1.0 You Are (Not) Alone' : 'HAIKYU!! The Dumpster Battle',
      poster_path: `/${id}.jpg`,
      release_date: id === '15137' ? '2007-09-01' : '2024-02-16',
    }));

    const result = await syncMalToAnimedia('user-1', 'yasinnkhann', 'smart_merge');

    expect(result.summary.updated).toBe(1);
    expect(result.summary.added).toBe(2);
    expect(mockPrismaShow.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id_userId: { id: '890', userId: 'user-1' } },
        update: expect.objectContaining({
          status: 'COMPLETED',
          current_episode: 26,
        }),
      })
    );
    expect(mockPrismaMovie.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id_userId: { id: '15137', userId: 'user-1' } },
        create: expect.objectContaining({ status: 'PLAN_TO_WATCH' }),
      })
    );
    expect(mockPrismaMovie.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id_userId: { id: '1012201', userId: 'user-1' } },
        create: expect.objectContaining({ status: 'PLAN_TO_WATCH' }),
      })
    );

    fetchSpy.mockRestore();
  });
});
