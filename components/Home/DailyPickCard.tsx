import { prisma } from '@/lib/prisma';
import Image from 'next/image';
import Link from 'next/link';
import { BiBot, BiRightArrowAlt } from 'react-icons/bi';
import { DailyPick } from '@prisma/client';
import { CommonMethods } from '@/utils/CommonMethods';
import { getMovieDetailsAction, getShowDetailsAction } from '@/app/actions/tmdbActions';
import { getGameDetailsAction } from '@/app/actions/igdbActions';

export default async function DailyPickCard({ pick }: { pick: DailyPick }) {
  // Fetch media details based on type
  let mediaTitle = '';
  let mediaImage = '';
  let mediaLink = '';

  if (pick.mediaType === 'MOVIE') {
    const media = await prisma.movie.findUnique({
      where: { id_userId: { id: pick.mediaId, userId: pick.userId } },
    });
    if (media) {
      mediaTitle = media.name;
      let imgPath = media.image;
      if (!imgPath) {
        const details = await getMovieDetailsAction(media.id);
        if (details) {
          imgPath = details.poster_path;
          await prisma.movie
            .update({
              where: { id_userId: { id: media.id, userId: pick.userId } },
              data: {
                image: details.poster_path || null,
                release_date: details.release_date || media.release_date || null,
              },
            })
            .catch(() => {});
        }
      }
      mediaImage = CommonMethods.getTheMovieDbImage(imgPath) as string;
      mediaLink = `/movie/${media.id}`;
    }
  } else if (pick.mediaType === 'SHOW') {
    const media = await prisma.show.findUnique({
      where: { id_userId: { id: pick.mediaId, userId: pick.userId } },
    });
    if (media) {
      mediaTitle = media.name;
      let imgPath = media.image;
      if (!imgPath) {
        const details = await getShowDetailsAction(media.id);
        if (details) {
          imgPath = details.poster_path;
          await prisma.show
            .update({
              where: { id_userId: { id: media.id, userId: pick.userId } },
              data: {
                image: details.poster_path || null,
                release_date: details.first_air_date || media.release_date || null,
                total_episodes: CommonMethods.getAiredEpisodeCount(details) ?? media.total_episodes,
              },
            })
            .catch(() => {});
        }
      }
      mediaImage = CommonMethods.getTheMovieDbImage(imgPath) as string;
      mediaLink = `/show/${media.id}`;
    }
  } else if (pick.mediaType === 'GAME') {
    const media = await prisma.game.findUnique({
      where: { id_userId: { id: pick.mediaId, userId: pick.userId } },
    });
    if (media) {
      mediaTitle = media.name;
      let imgPath = media.image;
      if (!imgPath) {
        const details = await getGameDetailsAction(media.id);
        if (details) {
          imgPath = details.coverUrl;
          await prisma.game
            .update({
              where: { id_userId: { id: media.id, userId: pick.userId } },
              data: {
                image: details.coverUrl || null,
                release_date: details.first_release_date
                  ? new Date(details.first_release_date * 1000).toISOString()
                  : media.release_date || null,
              },
            })
            .catch(() => {});
        }
      }
      mediaImage = CommonMethods.getIgdbImage(imgPath) as string;
      mediaLink = `/game/${media.id}`;
    }
  }

  if (!mediaTitle) return null; // Fallback if media got deleted

  return (
    <div className='group relative mb-12 overflow-hidden rounded-3xl border border-border bg-card shadow-sm'>
      <div className='flex flex-col md:flex-row'>
        {/* Media Poster */}
        <div className='relative h-64 w-full shrink-0 overflow-hidden bg-muted md:h-auto md:w-64'>
          {mediaImage ? (
            <Image
              src={mediaImage}
              alt={mediaTitle}
              fill
              className='object-cover transition-transform duration-700 group-hover:scale-105'
              sizes='(max-width: 768px) 100vw, 256px'
            />
          ) : (
            <div className='flex h-full w-full items-center justify-center text-muted-foreground'>
              No Image
            </div>
          )}
          {/* Overlay gradient */}
          <div className='absolute inset-0 bg-gradient-to-t from-background/80 to-transparent md:hidden' />
        </div>

        {/* Content */}
        <div className='flex flex-col justify-center p-6 md:p-10'>
          <div className='mb-2 flex items-center gap-2 text-sm font-semibold tracking-wider text-primary'>
            <BiBot size={20} className='animate-pulse' />
            AI DAILY PICK
          </div>

          <h2 className='mb-4 text-3xl font-extrabold text-foreground'>
            <Link href={mediaLink} prefetch={false} className='hover:underline'>
              {mediaTitle}
            </Link>
          </h2>

          <p className='mb-6 text-lg leading-relaxed text-muted-foreground'>
            &quot;{pick.pitch}&quot;
          </p>

          <div>
            <Link
              href={mediaLink}
              prefetch={false}
              className='inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 font-semibold text-white shadow transition-colors hover:bg-primary/90'
            >
              Start {pick.mediaType.toLowerCase()}
              <BiRightArrowAlt size={20} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
