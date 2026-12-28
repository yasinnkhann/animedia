import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MalSyncModal from '@/components/MalSync/MalSyncModal';

const mockRefetchUserMedia = vi.fn();
const mockRefresh = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}));

vi.mock('@/components/UserMediaProvider', () => ({
  useUserMedia: () => ({
    refetchUserMedia: mockRefetchUserMedia,
  }),
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('MalSyncModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRefetchUserMedia.mockResolvedValue(undefined);
  });

  it('auto-syncs immediately when a MAL username is already saved', async () => {
    const syncResponse = {
      malUsername: 'yasinnkhann',
      syncedAt: '2026-12-28T08:10:00.000Z',
      mode: 'smart_merge',
      summary: {
        totalMalEntries: 12,
        resolvedTitles: 10,
        added: 4,
        updated: 2,
        unchanged: 4,
        skippedNonMedia: 0,
        unmatchedCount: 0,
      },
      unmatched: [],
      changedSamples: [
        {
          id: '209867',
          mediaType: 'SHOW',
          name: "Frieren: Beyond Journey's End",
          action: 'added',
          status: 'COMPLETED',
        },
      ],
    };

    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ malUsername: 'yasinnkhann', malLastSyncedAt: null, configured: true }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(syncResponse), { status: 200 }));

    render(<MalSyncModal isOpen={true} onClose={vi.fn()} autoSyncIfConfigured={true} />);

    await waitFor(() => {
      expect(screen.getByText(/Synced 12 MAL entries into 10 Animedia titles/)).toBeInTheDocument();
    });

    expect(screen.getByText("Frieren: Beyond Journey's End")).toBeInTheDocument();
    expect(mockRefetchUserMedia).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/mal/sync',
      expect.objectContaining({ method: 'POST' })
    );

    fetchSpy.mockRestore();
  });

  it('prompts for MAL username on first setup and saves + syncs on submit', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ malUsername: null, malLastSyncedAt: null, configured: true }),
          {
            status: 200,
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ malUsername: 'yasinnkhann', malLastSyncedAt: null }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            malUsername: 'yasinnkhann',
            syncedAt: '2026-12-28T08:12:00.000Z',
            mode: 'smart_merge',
            summary: {
              totalMalEntries: 3,
              resolvedTitles: 3,
              added: 3,
              updated: 0,
              unchanged: 0,
              skippedNonMedia: 0,
              unmatchedCount: 0,
            },
            unmatched: [],
            changedSamples: [],
          }),
          { status: 200 }
        )
      );

    render(<MalSyncModal isOpen={true} onClose={vi.fn()} autoSyncIfConfigured={true} />);

    const input = await screen.findByLabelText(/MyAnimeList Username/i);
    fireEvent.change(input, { target: { value: 'yasinnkhann' } });
    fireEvent.click(screen.getByRole('button', { name: /Save & Sync Now/i }));

    await waitFor(() => {
      expect(screen.getByText(/Synced 3 MAL entries into 3 Animedia titles/)).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/mal/settings',
      expect.objectContaining({ method: 'PUT' })
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/mal/sync',
      expect.objectContaining({ method: 'POST' })
    );

    fetchSpy.mockRestore();
  });
});
