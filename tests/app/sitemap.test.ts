import { describe, it, expect } from 'vitest';
import sitemap from '@/app/sitemap';
import { CLIENT_BASE_URL } from '@/utils/constants';

describe('sitemap route generator', () => {
  it('includes static public routes and excludes disallowed catalog detail routes', async () => {
    const result = await sitemap();

    expect(result.length).toBe(12);
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ url: CLIENT_BASE_URL, priority: 1.0 }),
        expect.objectContaining({ url: `${CLIENT_BASE_URL}/discover` }),
        expect.objectContaining({ url: `${CLIENT_BASE_URL}/movies/popular` }),
        expect.objectContaining({ url: `${CLIENT_BASE_URL}/shows/popular` }),
        expect.objectContaining({ url: `${CLIENT_BASE_URL}/games/popular` }),
        expect.objectContaining({ url: `${CLIENT_BASE_URL}/people/popular` }),
        expect.objectContaining({ url: `${CLIENT_BASE_URL}/collections` }),
      ])
    );

    const disallowedPrefixes = ['/movie/', '/show/', '/game/', '/person/', '/collection/'];
    expect(
      result.some(entry =>
        disallowedPrefixes.some(prefix => entry.url.startsWith(`${CLIENT_BASE_URL}${prefix}`))
      )
    ).toBe(false);
  });
});
