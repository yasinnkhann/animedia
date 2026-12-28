'use client';

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useMounted } from '@/hooks/useMounted';
import MalSyncSection from './MalSyncSection';
import type { MalSyncResult } from '@/lib/services/malSync';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  autoSyncIfConfigured?: boolean;
  onSyncSuccess?: (result: MalSyncResult) => void;
}

export default function MalSyncModal(props: Props) {
  if (!props.isOpen) return null;
  return <MalSyncModalContent {...props} />;
}

function MalSyncModalContent({ onClose, autoSyncIfConfigured = true, onSyncSuccess }: Props) {
  const mounted = useMounted();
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

  return createPortal(
    <div
      className='animate-in fade-in fixed inset-0 z-[1050] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm'
      onClick={() => {
        if (!isSyncing) onClose();
      }}
      role='dialog'
      aria-modal='true'
      aria-labelledby='mal-sync-modal-title'
    >
      <div
        className='animate-in zoom-in-95 relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl'
        onClick={e => e.stopPropagation()}
      >
        <MalSyncSection
          variant='modal'
          autoSyncIfConfigured={autoSyncIfConfigured}
          onSyncSuccess={onSyncSuccess}
          onSyncingChange={setIsSyncing}
          onClose={onClose}
        />
      </div>
    </div>,
    document.body
  );
}
