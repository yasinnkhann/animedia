'use client';

import { useSession } from 'next-auth/react';
import { useQuery } from '@tanstack/react-query';
import Image from 'next/image';
import Link from 'next/link';
import { BiBot, BiRightArrowAlt } from 'react-icons/bi';

interface DailyPickResponse {
  status: 'ok' | 'missing_key' | 'empty_backlog' | 'empty' | 'error';
  message?: string;
  details?: {
    title: string;
    image: string;
    link: string;
    pitch: string;
    mediaType: string;
  };
}

export default function DailyPickClientSection() {
  const { data: session, status } = useSession();

  const { data, isLoading } = useQuery<DailyPickResponse>({
    queryKey: ['home-daily-pick', session?.user?.id],
    queryFn: async () => {
      const res = await fetch('/api/home/daily-pick');
      if (!res.ok) throw new Error('Failed to load daily pick');
      return res.json();
    },
    enabled: status === 'authenticated' && !!session?.user?.id,
    staleTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  if (status !== 'authenticated') return null;

  if (isLoading) {
    return <div className='h-32 w-full animate-pulse rounded-3xl bg-card/50' />;
  }

  if (!data || data.status === 'empty') return null;

  if (data.status === 'missing_key') {
    return (
      <div className='mb-12 rounded-3xl border border-red-500/30 bg-red-500/10 p-6 text-center text-red-500'>
        Error: GROQ_API_KEY is not set in this environment.
      </div>
    );
  }

  if (data.status === 'empty_backlog') {
    return (
      <div className='mb-12 rounded-3xl border border-border bg-card p-6 text-center text-muted-foreground'>
        Add some Movies, Shows, or Games to your Plan to Watch list to get a personalized AI Daily
        Pick!
      </div>
    );
  }

  if (data.status === 'error') {
    return (
      <div className='mb-12 rounded-3xl border border-red-500/30 bg-red-500/10 p-6 text-center text-red-500'>
        Error generating daily pick: {data.message}
      </div>
    );
  }

  const details = data.details;
  if (!details?.title) return null;

  return (
    <div className='group relative mb-12 overflow-hidden rounded-3xl border border-border bg-card shadow-sm'>
      <div className='flex flex-col md:flex-row'>
        <div className='relative h-64 w-full shrink-0 overflow-hidden bg-muted md:h-auto md:w-64'>
          {details.image ? (
            <Image
              src={details.image}
              alt={details.title}
              fill
              className='object-cover transition-transform duration-700 group-hover:scale-105'
              sizes='(max-width: 768px) 100vw, 256px'
            />
          ) : (
            <div className='flex h-full w-full items-center justify-center text-muted-foreground'>
              No Image
            </div>
          )}
          <div className='absolute inset-0 bg-gradient-to-t from-background/80 to-transparent md:hidden' />
        </div>

        <div className='flex flex-col justify-center p-6 md:p-10'>
          <div className='mb-2 flex items-center gap-2 text-sm font-semibold tracking-wider text-primary'>
            <BiBot size={20} className='animate-pulse' />
            AI DAILY PICK
          </div>

          <h2 className='mb-4 text-3xl font-extrabold text-foreground'>
            <Link href={details.link} prefetch={false} className='hover:underline'>
              {details.title}
            </Link>
          </h2>

          <p className='mb-6 text-lg leading-relaxed text-muted-foreground'>
            &quot;{details.pitch}&quot;
          </p>

          <div>
            <Link
              href={details.link}
              prefetch={false}
              className='inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 font-semibold text-white shadow transition-colors hover:bg-primary/90'
            >
              Start {details.mediaType.toLowerCase()}
              <BiRightArrowAlt size={20} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
