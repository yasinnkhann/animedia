import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SettingsModal from '@/components/Settings/SettingsModal';
import Header from '@/components/Header';

const mockSetTheme = vi.fn();
const mockSignIn = vi.fn();
const mockRefresh = vi.fn();
const mockRefetchUserMedia = vi.fn();

let mockSessionStatus: 'authenticated' | 'unauthenticated' | 'loading' = 'authenticated';

vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'dark',
    resolvedTheme: 'dark',
    setTheme: mockSetTheme,
  }),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    status: mockSessionStatus,
    data: mockSessionStatus === 'authenticated' ? { user: { id: 'user-1', name: 'Yasin' } } : null,
  }),
  signIn: (...args: any[]) => mockSignIn(...args),
  signOut: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({
    push: vi.fn(),
    refresh: mockRefresh,
  }),
}));

vi.mock('@/components/UserMediaProvider', () => ({
  useUserMedia: () => ({
    refetchUserMedia: mockRefetchUserMedia,
  }),
}));

vi.mock('@/components/Notifications/NotificationDropdown', () => ({
  default: () => <div data-testid='notifications-stub' />,
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('SettingsModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionStatus = 'authenticated';
    mockRefetchUserMedia.mockResolvedValue(undefined);
  });

  it('toggles Light, Dark, and System themes and keeps MAL sync ready without auto-running', async () => {
    const syncResponse = {
      malUsername: 'yasinnkhann',
      syncedAt: '2026-12-28T08:20:00.000Z',
      mode: 'smart_merge',
      summary: {
        totalMalEntries: 5,
        resolvedTitles: 4,
        added: 2,
        updated: 1,
        unchanged: 1,
        skippedNonMedia: 0,
        unmatchedCount: 0,
      },
      unmatched: [],
      changedSamples: [],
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

    render(<SettingsModal isOpen={true} onClose={vi.fn()} />);

    // Theme controls appear inside Settings
    const lightBtn = screen.getByRole('button', { name: 'Light' });
    fireEvent.click(lightBtn);
    expect(mockSetTheme).toHaveBeenCalledWith('light');

    fireEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(mockSetTheme).toHaveBeenCalledWith('system');

    // Wait for MAL settings to finish loading; verify it did NOT auto-run POST /api/mal/sync
    const syncBtn = await screen.findByRole('button', { name: /Sync from MAL/i });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith('/api/mal/settings');

    // Clicking Sync from MAL inside Settings triggers the sync
    fireEvent.click(syncBtn);

    await waitFor(() => {
      expect(screen.getByText(/Synced 5 MAL entries into 4 Animedia titles/)).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/mal/sync',
      expect.objectContaining({ method: 'POST' })
    );

    fetchSpy.mockRestore();
  });

  it('shows Appearance toggle and Sign In button for unauthenticated users', () => {
    mockSessionStatus = 'unauthenticated';
    render(<SettingsModal isOpen={true} onClose={vi.fn()} />);

    expect(screen.getByText('Appearance')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Light' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));
    expect(mockSignIn).toHaveBeenCalledTimes(1);
  });
});

describe('Header Settings Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionStatus = 'authenticated';
  });

  it('removes navbar theme toggle and puts Settings (with theme + MAL sync) in profile dropdown', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ malUsername: 'yasinnkhann', malLastSyncedAt: null, configured: true }),
          { status: 200 }
        )
      );

    render(<Header />);

    // Theme toggle removed from main navbar
    expect(screen.queryByRole('button', { name: 'Toggle Dark Mode' })).not.toBeInTheDocument();

    // Dropdown has Settings instead of standalone Sync from MAL
    expect(screen.queryByText('Sync from MAL')).not.toBeInTheDocument();
    const settingsItem = screen.getByText('Settings');
    fireEvent.click(settingsItem);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Light' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Sync from MAL/i })).toBeInTheDocument();

    fetchSpy.mockRestore();
  });

  it('exposes Settings button in navbar for unauthenticated users', () => {
    mockSessionStatus = 'unauthenticated';
    render(<Header />);

    expect(screen.queryByRole('button', { name: 'Toggle Dark Mode' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dark' })).toBeInTheDocument();
  });
});
