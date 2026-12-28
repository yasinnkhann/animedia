import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetServerSession, mockPrismaUser, mockVerifyPublicUser, mockSyncMalToAnimedia } =
  vi.hoisted(() => ({
    mockGetServerSession: vi.fn(),
    mockPrismaUser: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    mockVerifyPublicUser: vi.fn(),
    mockSyncMalToAnimedia: vi.fn(),
  }));

vi.mock('next-auth', () => ({
  getServerSession: mockGetServerSession,
}));

vi.mock('@/lib/authOptions', () => ({
  authOptions: {},
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: mockPrismaUser,
  },
}));

vi.mock('@/lib/api/malClient', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api/malClient')>();
  return {
    ...actual,
    malClient: {
      verifyPublicUser: (...args: any[]) => mockVerifyPublicUser(...args),
    },
  };
});

vi.mock('@/lib/services/malSync', () => ({
  syncMalToAnimedia: (...args: any[]) => mockSyncMalToAnimedia(...args),
}));

import { GET as getMalSettings, PUT as putMalSettings } from '@/app/api/mal/settings/route';
import { POST as postMalSync } from '@/app/api/mal/sync/route';
import { MalApiError } from '@/lib/api/malClient';

describe('/api/mal/settings & /api/mal/sync routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MAL_CLIENT_ID = 'test-mal-client-id';
  });

  it('rejects unauthenticated requests with 401', async () => {
    mockGetServerSession.mockResolvedValue(null);

    const getRes = await getMalSettings();
    const putRes = await putMalSettings(
      new Request('http://localhost/api/mal/settings', {
        method: 'PUT',
        body: JSON.stringify({ malUsername: 'yasinnkhann' }),
      })
    );
    const syncRes = await postMalSync(
      new Request('http://localhost/api/mal/sync', { method: 'POST', body: '{}' })
    );

    expect(getRes.status).toBe(401);
    expect(putRes.status).toBe(401);
    expect(syncRes.status).toBe(401);
  });

  it('GET /api/mal/settings returns saved username and last sync timestamp', async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: 'user-1' } });
    mockPrismaUser.findUnique.mockResolvedValue({
      malUsername: 'yasinnkhann',
      malLastSyncedAt: new Date('2026-12-28T08:00:00Z'),
    });

    const res = await getMalSettings();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({
      malUsername: 'yasinnkhann',
      malLastSyncedAt: '2026-12-28T08:00:00.000Z',
      configured: true,
    });
  });

  it('PUT /api/mal/settings verifies username and saves it, or surfaces 403 for private lists', async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: 'user-1' } });
    mockVerifyPublicUser.mockRejectedValueOnce(new MalApiError('List is private', 403));

    const errRes = await putMalSettings(
      new Request('http://localhost/api/mal/settings', {
        method: 'PUT',
        body: JSON.stringify({ malUsername: 'private_user' }),
      })
    );
    expect(errRes.status).toBe(403);

    mockVerifyPublicUser.mockResolvedValueOnce('yasinnkhann');
    mockPrismaUser.findUnique.mockResolvedValueOnce({
      malUsername: null,
      malLastSyncedAt: null,
    });
    mockPrismaUser.update.mockResolvedValueOnce({
      malUsername: 'yasinnkhann',
      malLastSyncedAt: null,
    });

    const okRes = await putMalSettings(
      new Request('http://localhost/api/mal/settings', {
        method: 'PUT',
        body: JSON.stringify({ malUsername: 'yasinnkhann' }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({ malUsername: 'yasinnkhann' });
  });

  it('POST /api/mal/sync returns 400 when no username saved and uses saved username when set', async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: 'user-1' } });
    mockPrismaUser.findUnique.mockResolvedValueOnce({ malUsername: null });

    const missingRes = await postMalSync(
      new Request('http://localhost/api/mal/sync', { method: 'POST', body: '{}' })
    );
    expect(missingRes.status).toBe(400);
    expect((await missingRes.json()).code).toBe('MAL_USERNAME_REQUIRED');

    mockPrismaUser.findUnique.mockResolvedValueOnce({ malUsername: 'yasinnkhann' });
    mockSyncMalToAnimedia.mockResolvedValueOnce({
      malUsername: 'yasinnkhann',
      syncedAt: '2026-12-28T08:05:00.000Z',
      mode: 'smart_merge',
      summary: {
        totalMalEntries: 10,
        resolvedTitles: 8,
        added: 5,
        updated: 2,
        unchanged: 1,
        skippedNonMedia: 0,
        unmatchedCount: 0,
      },
      unmatched: [],
      changedSamples: [],
    });

    const okRes = await postMalSync(
      new Request('http://localhost/api/mal/sync', { method: 'POST', body: '{}' })
    );
    expect(okRes.status).toBe(200);
    expect(mockSyncMalToAnimedia).toHaveBeenCalledWith('user-1', 'yasinnkhann', 'smart_merge');
  });
});
