'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUserMedia } from '@/components/UserMediaProvider';
import { CommonMethods } from '@/utils/CommonMethods';
import { IoMdClose } from 'react-icons/io';
import {
  FiRefreshCw,
  FiCheckCircle,
  FiAlertCircle,
  FiSettings,
  FiExternalLink,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import type { MalSyncMode, MalSyncResult } from '@/lib/services/malSync';

export interface MalSyncSectionProps {
  autoSyncIfConfigured?: boolean;
  onSyncSuccess?: (result: MalSyncResult) => void;
  onSyncingChange?: (isSyncing: boolean) => void;
  onNavigateAway?: () => void;
  onClose?: () => void;
  variant?: 'modal' | 'embedded';
}

const SYNC_MODE_OPTIONS: Array<{ value: MalSyncMode; label: string; description: string }> = [
  {
    value: 'smart_merge',
    label: 'Smart Merge (Recommended)',
    description: 'Adds missing titles and advances episodes/ratings without wiping local edits.',
  },
  {
    value: 'overwrite',
    label: 'Overwrite from MAL',
    description: 'Replaces Animedia status, episodes, and ratings with your MAL values.',
  },
  {
    value: 'add_missing',
    label: 'Add Missing Only',
    description: 'Imports titles not in Animedia and leaves existing entries untouched.',
  },
];

export default function MalSyncSection({
  autoSyncIfConfigured = true,
  onSyncSuccess,
  onSyncingChange,
  onNavigateAway,
  onClose,
  variant = 'embedded',
}: MalSyncSectionProps) {
  const router = useRouter();
  const { refetchUserMedia } = useUserMedia();

  const [isLoadingSettings, setIsLoadingSettings] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  const [savedUsername, setSavedUsername] = useState<string | null>(null);
  const [usernameInput, setUsernameInput] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [mode, setMode] = useState<MalSyncMode>('smart_merge');
  const [showSettings, setShowSettings] = useState(false);
  const [showUnmatched, setShowUnmatched] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<MalSyncResult | null>(null);

  const initStartedRef = useRef(false);

  useEffect(() => {
    onSyncingChange?.(isSyncing);
  }, [isSyncing, onSyncingChange]);

  const runSync = async (targetUsername?: string, targetMode: MalSyncMode = mode) => {
    setError(null);
    setIsSyncing(true);
    try {
      const res = await fetch('/api/mal/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(targetUsername ? { username: targetUsername } : {}),
          mode: targetMode,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        const message = data?.error || 'Failed to sync from MyAnimeList';
        setError(message);
        if (data?.code === 'MAL_USERNAME_REQUIRED') {
          setShowSettings(true);
        }
        toast.error(message);
        return;
      }

      const typed = data as MalSyncResult;
      setSyncResult(typed);
      setSavedUsername(typed.malUsername);
      setUsernameInput(typed.malUsername);
      setLastSyncedAt(typed.syncedAt);
      setShowSettings(false);

      await refetchUserMedia();
      onSyncSuccess?.(typed);
      router.refresh();

      toast.success(
        `MAL sync complete: ${typed.summary.added} added, ${typed.summary.updated} updated`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Network error during MAL sync';
      setError(message);
      toast.error(message);
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;

    const loadSettings = async () => {
      try {
        const res = await fetch('/api/mal/settings');
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error || 'Failed to load MAL settings');
          setShowSettings(true);
          return;
        }

        const existingUsername: string | null = data?.malUsername ?? null;
        setSavedUsername(existingUsername);
        setUsernameInput(existingUsername ?? '');
        setLastSyncedAt(data?.malLastSyncedAt ?? null);

        if (existingUsername && autoSyncIfConfigured) {
          setIsLoadingSettings(false);
          await runSync(existingUsername, 'smart_merge');
          return;
        }

        if (!existingUsername) {
          setShowSettings(true);
        }
      } catch {
        setError('Could not load MAL sync settings.');
        setShowSettings(true);
      } finally {
        setIsLoadingSettings(false);
      }
    };

    loadSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = usernameInput.trim();
    if (!trimmed) {
      setError('Please enter your MyAnimeList username.');
      return;
    }

    setError(null);
    setIsSavingSettings(true);
    try {
      const res = await fetch('/api/mal/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ malUsername: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data?.error || 'Could not verify MyAnimeList user';
        setError(msg);
        toast.error(msg);
        return;
      }

      setSavedUsername(data.malUsername);
      setUsernameInput(data.malUsername || trimmed);
      setIsSavingSettings(false);
      await runSync(data.malUsername, mode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to verify MAL username';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    setIsSavingSettings(true);
    try {
      const res = await fetch('/api/mal/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ malUsername: null }),
      });
      if (res.ok) {
        setSavedUsername(null);
        setUsernameInput('');
        setLastSyncedAt(null);
        setSyncResult(null);
        setShowSettings(true);
        toast.success('Disconnected MyAnimeList username');
      }
    } catch {
      toast.error('Failed to disconnect MAL username');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleItemNavigation = () => {
    onNavigateAway?.();
    onClose?.();
  };

  const modeLabel =
    SYNC_MODE_OPTIONS.find(o => o.value === mode)?.label.replace(' (Recommended)', '') ||
    'Smart Merge';

  const subtitle = savedUsername
    ? `Linked to @${savedUsername}${lastSyncedAt ? ` · Last synced ${new Date(lastSyncedAt).toLocaleString()}` : ''}`
    : 'Connect your public MAL username for 1-click watchlist syncing';

  const bodyContent = (
    <div
      className={
        variant === 'modal' ? 'custom-scrollbar flex-1 space-y-5 overflow-y-auto p-6' : 'space-y-4'
      }
    >
      {isLoadingSettings && (
        <div className='flex flex-col items-center justify-center py-8 text-center'>
          <FiRefreshCw className='mb-3 animate-spin text-primary' size={26} />
          <p className='text-sm text-muted-foreground'>Checking MyAnimeList connection...</p>
        </div>
      )}

      {!isLoadingSettings && isSyncing && (
        <div className='flex flex-col items-center justify-center rounded-xl border border-border/60 bg-muted/20 px-4 py-8 text-center'>
          <FiRefreshCw className='mb-3 animate-spin text-primary' size={30} />
          <p className='font-semibold text-foreground'>
            Syncing @{savedUsername || usernameInput} from MyAnimeList...
          </p>
          <p className='mt-1 text-xs text-muted-foreground'>
            Mapping MAL entries to TMDB, merging multi-season shows, and updating your library.
          </p>
        </div>
      )}

      {!isLoadingSettings && error && (
        <div className='flex items-start gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-400'>
          <FiAlertCircle className='mt-0.5 shrink-0' size={18} />
          <div className='min-w-0 flex-1'>
            <p className='font-medium text-red-700 dark:text-red-300'>Sync issue</p>
            <p className='mt-0.5 break-words opacity-90'>{error}</p>
          </div>
        </div>
      )}

      {!isLoadingSettings && !isSyncing && (showSettings || !savedUsername) && (
        <form onSubmit={handleSaveAndSync} className='space-y-4'>
          <div>
            <label
              htmlFor='mal-username-input'
              className='mb-1.5 block text-sm font-semibold text-foreground'
            >
              MyAnimeList Username or Profile URL
            </label>
            <input
              id='mal-username-input'
              type='text'
              value={usernameInput}
              onChange={e => setUsernameInput(e.target.value)}
              placeholder='e.g. yasinnkhann or https://myanimelist.net/profile/yasinnkhann'
              className='w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'
              autoFocus={variant === 'modal'}
            />
            <p className='mt-1.5 text-xs text-muted-foreground'>
              Your MAL anime list must be set to Public in your MyAnimeList privacy settings.
            </p>
          </div>

          <div>
            <span className='mb-2 block text-sm font-semibold text-foreground'>
              Conflict Handling
            </span>
            <div className='space-y-2'>
              {SYNC_MODE_OPTIONS.map(opt => (
                <label
                  key={opt.value}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                    mode === opt.value
                      ? 'border-primary bg-primary/5'
                      : 'border-border/70 bg-muted/20 hover:bg-muted/40'
                  }`}
                >
                  <input
                    type='radio'
                    name='mal-sync-mode'
                    value={opt.value}
                    checked={mode === opt.value}
                    onChange={() => setMode(opt.value)}
                    className='mt-1 accent-primary'
                  />
                  <div>
                    <div className='text-sm font-medium text-foreground'>{opt.label}</div>
                    <div className='text-xs text-muted-foreground'>{opt.description}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className='flex flex-wrap items-center justify-between gap-3 pt-1'>
            {savedUsername ? (
              <button
                type='button'
                onClick={handleDisconnect}
                disabled={isSavingSettings}
                className='text-xs font-medium text-red-600 transition-colors hover:text-red-500 disabled:opacity-50 dark:text-red-400 dark:hover:text-red-300'
              >
                Disconnect MAL username
              </button>
            ) : (
              <span />
            )}

            <button
              type='submit'
              disabled={isSavingSettings || !usernameInput.trim()}
              className='inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-primary/90 disabled:opacity-50'
            >
              <FiRefreshCw size={15} className={isSavingSettings ? 'animate-spin' : ''} />
              {isSavingSettings ? 'Verifying...' : 'Save & Sync Now'}
            </button>
          </div>
        </form>
      )}

      {variant === 'embedded' &&
        !isLoadingSettings &&
        !isSyncing &&
        savedUsername &&
        !showSettings &&
        !syncResult && (
          <div className='flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-background/60 p-3.5'>
            <div className='min-w-0'>
              <div className='text-sm font-medium text-foreground'>Ready to sync</div>
              <div className='text-xs text-muted-foreground'>Mode: {modeLabel}</div>
            </div>
            <button
              type='button'
              onClick={() => runSync(savedUsername, mode)}
              className='inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-primary/90'
            >
              <FiRefreshCw size={15} />
              <span>Sync from MAL</span>
            </button>
          </div>
        )}

      {!isLoadingSettings && !isSyncing && syncResult && (
        <div className='space-y-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2 text-sm font-semibold text-emerald-600 dark:text-emerald-400'>
              <FiCheckCircle size={18} />
              <span>
                Synced {syncResult.summary.totalMalEntries} MAL entries into{' '}
                {syncResult.summary.resolvedTitles} Animedia titles
              </span>
            </div>
            {variant === 'embedded' && savedUsername && !showSettings && (
              <button
                type='button'
                onClick={() => runSync(savedUsername, mode)}
                className='inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-primary/90'
              >
                <FiRefreshCw size={13} />
                <span>Sync Again</span>
              </button>
            )}
          </div>

          <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
            <div className='rounded-xl border border-border/60 bg-background/60 p-3 text-center'>
              <div className='text-2xl font-bold text-emerald-600 dark:text-emerald-400'>
                {syncResult.summary.added}
              </div>
              <div className='text-xs text-muted-foreground'>Added</div>
            </div>
            <div className='rounded-xl border border-border/60 bg-background/60 p-3 text-center'>
              <div className='text-2xl font-bold text-blue-600 dark:text-blue-400'>
                {syncResult.summary.updated}
              </div>
              <div className='text-xs text-muted-foreground'>Updated</div>
            </div>
            <div className='rounded-xl border border-border/60 bg-background/60 p-3 text-center'>
              <div className='text-2xl font-bold text-foreground'>
                {syncResult.summary.unchanged}
              </div>
              <div className='text-xs text-muted-foreground'>Unchanged</div>
            </div>
            <div className='rounded-xl border border-border/60 bg-background/60 p-3 text-center'>
              <div className='text-2xl font-bold text-amber-600 dark:text-amber-400'>
                {syncResult.summary.unmatchedCount}
              </div>
              <div className='text-xs text-muted-foreground'>Unmatched</div>
            </div>
          </div>

          {syncResult.changedSamples.length > 0 && (
            <div>
              <h4 className='mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground'>
                Recent Changes
              </h4>
              <div className='max-h-44 space-y-1.5 overflow-y-auto pr-1'>
                {syncResult.changedSamples.map(item => (
                  <Link
                    key={`${item.mediaType}-${item.id}`}
                    href={CommonMethods.getDetailsPageRoute(
                      item.mediaType === 'MOVIE' ? 'movie' : 'show',
                      item.id,
                      item.name
                    )}
                    onClick={handleItemNavigation}
                    className='flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-background/60 px-3 py-2 text-sm no-underline transition-colors hover:bg-muted/50'
                  >
                    <div className='min-w-0 flex-1'>
                      <span className='block truncate font-medium text-foreground'>
                        {item.name}
                      </span>
                      <span className='text-xs text-muted-foreground'>
                        {item.mediaType === 'MOVIE' ? 'Movie' : 'TV Show'} ·{' '}
                        {CommonMethods.renderTableStatus(item.status)}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                        item.action === 'added'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                          : 'bg-blue-500/15 text-blue-700 dark:text-blue-400'
                      }`}
                    >
                      {item.action === 'added' ? 'Added' : 'Updated'}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {syncResult.unmatched.length > 0 && (
            <div className='rounded-xl border border-amber-500/30 bg-amber-500/5 p-3'>
              <button
                type='button'
                onClick={() => setShowUnmatched(v => !v)}
                className='flex w-full items-center justify-between text-left text-xs font-semibold text-amber-700 dark:text-amber-300'
              >
                <span>
                  {syncResult.unmatched.length} entry/entries could not be auto-matched to TMDB
                </span>
                <span>{showUnmatched ? 'Hide' : 'Show'}</span>
              </button>
              {showUnmatched && (
                <div className='mt-2 max-h-40 space-y-1.5 overflow-y-auto pt-1'>
                  {syncResult.unmatched.map(u => (
                    <div
                      key={u.malId}
                      className='flex items-center justify-between gap-2 text-xs text-muted-foreground'
                    >
                      <span className='truncate'>
                        {u.title} ({u.mediaType})
                      </span>
                      <Link
                        href={`/search?q=${encodeURIComponent(u.title)}`}
                        onClick={handleItemNavigation}
                        className='inline-flex shrink-0 items-center gap-1 text-primary hover:underline'
                      >
                        <span>Search</span>
                        <FiExternalLink size={11} />
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (variant === 'embedded') {
    return (
      <div className='space-y-4'>
        <div className='flex items-start justify-between gap-3'>
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <FiRefreshCw
                className={`text-primary ${isSyncing ? 'animate-spin' : ''}`}
                size={18}
              />
              <h3 className='text-base font-semibold text-foreground'>Sync from MyAnimeList</h3>
            </div>
            <p className='mt-0.5 text-xs text-muted-foreground'>{subtitle}</p>
          </div>
          {savedUsername && (
            <button
              type='button'
              onClick={() => setShowSettings(s => !s)}
              disabled={isSyncing}
              className={`rounded-full p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 ${
                showSettings ? 'bg-muted text-foreground' : ''
              }`}
              title='Configure MAL sync settings'
              aria-label='Toggle MAL sync settings'
            >
              <FiSettings size={16} />
            </button>
          )}
        </div>
        {bodyContent}
      </div>
    );
  }

  return (
    <>
      <div className='flex shrink-0 items-start justify-between border-b border-border/60 p-6 pb-4'>
        <div className='min-w-0 pr-4'>
          <div className='flex items-center gap-2'>
            <FiRefreshCw className={`text-primary ${isSyncing ? 'animate-spin' : ''}`} size={20} />
            <h2 id='mal-sync-modal-title' className='text-xl font-bold text-foreground'>
              Sync from MyAnimeList
            </h2>
          </div>
          <p className='mt-0.5 text-sm text-muted-foreground'>{subtitle}</p>
        </div>
        <div className='flex items-center gap-1'>
          {savedUsername && (
            <button
              type='button'
              onClick={() => setShowSettings(s => !s)}
              disabled={isSyncing}
              className={`rounded-full p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 ${
                showSettings ? 'bg-muted text-foreground' : ''
              }`}
              title='MAL Sync Settings'
              aria-label='Toggle MAL sync settings'
            >
              <FiSettings size={18} />
            </button>
          )}
          {onClose && (
            <button
              type='button'
              onClick={onClose}
              disabled={isSyncing}
              className='rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40'
              aria-label='Close dialog'
            >
              <IoMdClose size={20} />
            </button>
          )}
        </div>
      </div>

      {bodyContent}

      <div className='flex shrink-0 items-center justify-between border-t border-border/60 bg-muted/20 px-6 py-4'>
        <span className='text-xs text-muted-foreground'>Mode: {modeLabel}</span>
        <div className='flex items-center gap-2'>
          {onClose && (
            <button
              type='button'
              onClick={onClose}
              disabled={isSyncing}
              className='rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-40'
            >
              Close
            </button>
          )}
          {savedUsername && !showSettings && (
            <button
              type='button'
              onClick={() => runSync(savedUsername, mode)}
              disabled={isSyncing || isLoadingSettings}
              className='inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-primary/90 disabled:opacity-50'
            >
              <FiRefreshCw size={15} className={isSyncing ? 'animate-spin' : ''} />
              {isSyncing ? 'Syncing...' : 'Sync Again'}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
