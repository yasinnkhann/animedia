'use client';

import { useTheme } from 'next-themes';
import { useMounted } from '@/hooks/useMounted';
import { BsSun, BsMoon } from 'react-icons/bs';
import { FiMonitor } from 'react-icons/fi';

interface ThemeSwitcherProps {
  variant?: 'icon' | 'segmented';
}

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: BsSun },
  { value: 'dark', label: 'Dark', icon: BsMoon },
  { value: 'system', label: 'System', icon: FiMonitor },
] as const;

export default function ThemeSwitcher({ variant = 'icon' }: ThemeSwitcherProps) {
  const mounted = useMounted();
  const { theme, resolvedTheme, setTheme } = useTheme();

  if (!mounted) {
    return variant === 'segmented' ? (
      <div className='h-10 w-full animate-pulse rounded-xl bg-muted/50' />
    ) : (
      <div className='h-8 w-8' />
    );
  }

  if (variant === 'segmented') {
    const activeTheme = theme || 'system';
    return (
      <div
        role='group'
        aria-label='Theme preference'
        className='grid grid-cols-3 gap-1.5 rounded-xl border border-border/70 bg-background/80 p-1'
      >
        {THEME_OPTIONS.map(option => {
          const Icon = option.icon;
          const isSelected = activeTheme === option.value;
          return (
            <button
              key={option.value}
              type='button'
              onClick={() => setTheme(option.value)}
              aria-pressed={isSelected}
              className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-all ${
                isSelected
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              }`}
            >
              <Icon size={15} />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const isDark = resolvedTheme === 'dark';

  return (
    <button
      type='button'
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      className='flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground transition-all hover:bg-muted/80 hover:text-foreground'
      aria-label='Toggle Dark Mode'
    >
      {isDark ? <BsSun size={18} /> : <BsMoon size={18} />}
    </button>
  );
}
