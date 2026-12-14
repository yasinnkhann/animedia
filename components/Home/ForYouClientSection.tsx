'use client';

import { useSession } from 'next-auth/react';
import { useQuery } from '@tanstack/react-query';
import ForYouSection from '../HorizontalScroller/ForYou/ForYouSection';
import ForYouScrollerSkeleton from '../Skeletons/ForYouScrollerSkeleton';
import { IMediaItem } from '@/types';

export default function ForYouClientSection() {
  const { data: session, status } = useSession();

  const { data, isLoading } = useQuery<{ items: IMediaItem[] }>({
    queryKey: ['home-for-you', session?.user?.id],
    queryFn: async () => {
      const res = await fetch('/api/home/for-you');
      if (!res.ok) throw new Error('Failed to load recommendations');
      return res.json();
    },
    enabled: status === 'authenticated' && !!session?.user?.id,
    staleTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  if (status !== 'authenticated') return null;
  if (isLoading) return <ForYouScrollerSkeleton />;
  if (!data?.items?.length) return null;

  return <ForYouSection forYouData={data.items} />;
}
