import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import { fetchUserMedia } from '@/app/actions/userMediaActions';
import { getForYouRecommendations } from '@/lib/recommendations';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ items: [] }, { status: 401 });
  }

  try {
    const userMedia = await fetchUserMedia();
    const items = await getForYouRecommendations(
      userMedia.userMovies,
      userMedia.userShows,
      userMedia.userGames
    );
    return NextResponse.json({ items });
  } catch (error) {
    console.error('Error in /api/home/for-you:', error);
    return NextResponse.json(
      { items: [], error: 'Failed to load recommendations' },
      { status: 500 }
    );
  }
}
