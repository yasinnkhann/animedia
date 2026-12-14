import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import { fetchUserMedia } from '@/app/actions/userMediaActions';
import { getForYouRecommendations } from '@/lib/recommendations';
import ForYouSection from '../HorizontalScroller/ForYou/ForYouSection';
import { IMediaItem } from '@/types';

export default async function ForYouServerSection() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;

  let forYouData: IMediaItem[] = [];

  try {
    const userMedia = await fetchUserMedia();

    if (userMedia) {
      forYouData = await getForYouRecommendations(
        userMedia.userMovies,
        userMedia.userShows,
        userMedia.userGames
      );
    }
  } catch (error) {
    console.error('Error in ForYouServerSection:', error);
    return null;
  }

  return <ForYouSection forYouData={forYouData} />;
}
