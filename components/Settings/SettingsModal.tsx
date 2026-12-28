'use client';

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useSession, signIn } from 'next-auth/react';
import { useTheme } from 'next-themes';
import { useMounted } from '@/hooks/useMounted';
import ThemeSwitcher from '@/components/ThemeSwitcher';
import MalSyncSection from '@/components/MalSync/MalSyncSection';
import { IoMdClose } from 'react-icons/io';
import { FiSettings, FiRefreshCw } from 'react-icons/fi';
import { BsSun, BsMoon } from 'react-icons/bs';
import { BiLogIn } from 'react-icons/bi';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function SettingsModal(props: SettingsModalProps) {
  if (!props.isOpen) return null;
  return <SettingsModalContent {...props} />;
}

function SettingsModalContent({ onClose }: SettingsModalProps) {
  const mounted = useMounted();
  const { status } = useSession();
  const { resolvedTheme } = useTheme();
  const [isSyncing, setIsSyncing] = useState(false);

  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSyncing) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isSyncing]);

  if (!mounted) return null;

  const isDark = resolvedTheme === 'dark';

  return createPortal(
    <div
      className='animate-in fade-in fixed inset-0 z-[1050] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm'
      onClick={() => {
        if (!isSyncing) onClose();
      }}
      role='dialog'
      aria-modal='true'
      aria-labelledby='settings-modal-title'
    >
      <div
        className='animate-in zoom-in-95 relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl'
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className='flex shrink-0 items-start justify-between border-b border-border/60 p-6 pb-4'>
          <div className='min-w-0 pr-4'>
            <div className='flex items-center gap-2'>
              <FiSettings className='text-primary' size={20} />
              <h2 id='settings-modal-title' className='text-xl font-bold text-foreground'>
                Settings
              </h2>
            </div>
            <p className='mt-0.5 text-sm text-muted-foreground'>
              Customize appearance and sync connected lists
            </p>
          </div>
          <button
            type='button'
            onClick={onClose}
            disabled={isSyncing}
            className='rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40'
            aria-label='Close settings'
          >
            <IoMdClose size={20} />
          </button>
        </div>

        {/* Body */}
        <div className='custom-scrollbar flex-1 space-y-5 overflow-y-auto p-6'>
          {/* Appearance Section */}
          <section className='space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4'>
            <div className='flex items-center justify-between gap-3'>
              <div className='flex items-center gap-2'>
                {isDark ? (
                  <BsMoon className='text-primary' size={17} />
                ) : (
                  <BsSun className='text-primary' size={17} />
                )}
                <div>
                  <h3 className='text-base font-semibold text-foreground'>Appearance</h3>
                  <p className='text-xs text-muted-foreground'>
                    Toggle Dark Mode, Light Mode, or follow your device setting.
                  </p>
                </div>
              </div>
              <span className='shrink-0 rounded-full border border-border bg-background/80 px-2.5 py-0.5 text-xs font-medium text-muted-foreground'>
                {isDark ? 'Dark' : 'Light'}
              </span>
            </div>

            <ThemeSwitcher variant='segmented' />
          </section>

          {/* MyAnimeList Sync Section */}
          <section className='rounded-xl border border-border/70 bg-muted/20 p-4'>
            {status === 'authenticated' ? (
              <MalSyncSection
                variant='embedded'
                autoSyncIfConfigured={false}
                onSyncingChange={setIsSyncing}
                onNavigateAway={onClose}
              />
            ) : (
              <div className='flex flex-wrap items-center justify-between gap-3'>
                <div className='min-w-0'>
                  <div className='flex items-center gap-2'>
                    <FiRefreshCw className='text-primary' size={17} />
                    <h3 className='text-base font-semibold text-foreground'>
                      Sync from MyAnimeList
                    </h3>
                  </div>
                  <p className='mt-0.5 text-xs text-muted-foreground'>
                    Sign in to link your MyAnimeList username and sync your watchlist.
                  </p>
                </div>
                <button
                  type='button'
                  onClick={() => {
                    onClose();
                    signIn();
                  }}
                  className='inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:bg-primary/90'
                >
                  <BiLogIn size={16} />
                  <span>Sign In</span>
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className='flex shrink-0 items-center justify-end border-t border-border/60 bg-muted/20 px-6 py-4'>
          <button
            type='button'
            onClick={onClose}
            disabled={isSyncing}
            className='rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-40'
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
