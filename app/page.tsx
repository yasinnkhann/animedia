import HomePageClient from '../components/HomePageClient';
import { Suspense } from 'react';
import PopularServerSection from '@/components/Home/PopularServerSection';
import TrendingServerSection from '@/components/Home/TrendingServerSection';
import ForYouClientSection from '@/components/Home/ForYouClientSection';
import DailyPickClientSection from '@/components/Home/DailyPickClientSection';
import HorizontalScrollerSkeleton from '@/components/Skeletons/HorizontalScrollerSkeleton';

export const metadata = {
  title: 'Home',
};

export const revalidate = 3600;
export const maxDuration = 60;

export default async function Home() {
  const popular = 'movies';
  const trending = 'shows';
  const time = 'day';

  return (
    <HomePageClient
      popular={popular}
      trending={trending}
      time={time}
      forYouContent={<ForYouClientSection />}
      dailyPickContent={<DailyPickClientSection />}
      popularContent={
        <Suspense fallback={<HorizontalScrollerSkeleton />}>
          <PopularServerSection key={`popular-${popular}`} popular={popular} />
        </Suspense>
      }
      trendingContent={
        <Suspense fallback={<HorizontalScrollerSkeleton />}>
          <TrendingServerSection
            key={`trending-${trending}-${time}`}
            trending={trending}
            time={time}
          />
        </Suspense>
      }
    />
  );
}
