import { prisma } from '@/lib/prisma';
import { createGroq } from '@ai-sdk/groq';
import { generateText } from 'ai';
import { DailyPick, MediaType } from '@prisma/client';
import { CommonMethods } from '@/utils/CommonMethods';
import { getMovieDetailsAction, getShowDetailsAction } from '@/app/actions/tmdbActions';
import { getGameDetailsAction } from '@/app/actions/igdbActions';

function toImageUrl(img: string | { src: string } | null | undefined): string {
  if (!img) return '';
  if (typeof img === 'string') return img;
  return img.src || '';
}

function shuffleArray<T>(array: T[]): T[] {
  const newArray = [...array];
  for (let i = newArray.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [newArray[i], newArray[j]] = [newArray[j], newArray[i]];
  }
  return newArray;
}

export type DailyPickResult =
  | { status: 'ok'; pick: DailyPick }
  | { status: 'missing_key' }
  | { status: 'empty_backlog' }
  | { status: 'error'; message: string };

export interface DailyPickDetails {
  title: string;
  image: string;
  link: string;
  pitch: string;
  mediaType: MediaType;
}

export async function getOrCreateDailyPick(userId: string): Promise<DailyPickResult> {
  if (!process.env.GROQ_API_KEY) {
    return { status: 'missing_key' };
  }

  const today = new Date();
  const dateString = today.toISOString().split('T')[0];

  const existingPick = await prisma.dailyPick.findUnique({
    where: {
      userId_date: {
        userId,
        date: dateString,
      },
    },
  });

  if (existingPick) {
    return { status: 'ok', pick: existingPick };
  }

  const [completedMovies, completedShows, completedGames, ptwMovies, ptwShows, ptwGames] =
    await Promise.all([
      prisma.movie.findMany({
        where: { userId, status: 'COMPLETED' },
        select: { name: true, rating: true },
        orderBy: { rating: 'desc' },
        take: 30,
      }),
      prisma.show.findMany({
        where: { userId, status: 'COMPLETED' },
        select: { name: true, rating: true },
        orderBy: { rating: 'desc' },
        take: 30,
      }),
      prisma.game.findMany({
        where: { userId, status: 'PLAYED' },
        select: { name: true, rating: true },
        orderBy: { rating: 'desc' },
        take: 30,
      }),
      prisma.movie.findMany({
        where: { userId, status: 'PLAN_TO_WATCH' },
        select: { id: true, name: true },
      }),
      prisma.show.findMany({
        where: { userId, status: 'PLAN_TO_WATCH' },
        select: { id: true, name: true },
      }),
      prisma.game.findMany({
        where: { userId, status: 'PLAN_TO_PLAY' },
        select: { id: true, name: true },
      }),
    ]);

  const totalPtw = ptwMovies.length + ptwShows.length + ptwGames.length;
  if (totalPtw === 0) {
    return { status: 'empty_backlog' };
  }

  const completedText = `
Movies: ${completedMovies.map(m => `${m.name} (Rated: ${m.rating || 'N/A'}/10)`).join(', ')}
Shows: ${completedShows.map(s => `${s.name} (Rated: ${s.rating || 'N/A'}/10)`).join(', ')}
Games: ${completedGames.map(g => `${g.name} (Rated: ${g.rating || 'N/A'}/10)`).join(', ')}
  `.trim();

  // Randomly sample up to 15 items per category so the AI sees fresh candidates every day
  // without exceeding the 6000 TPM limit
  const sampledMovies = shuffleArray(ptwMovies).slice(0, 15);
  const sampledShows = shuffleArray(ptwShows).slice(0, 15);
  const sampledGames = shuffleArray(ptwGames).slice(0, 15);

  const backlogText = `
Movies: ${sampledMovies.map(m => `${m.name} [ID: ${m.id}]`).join(', ')}
Shows: ${sampledShows.map(s => `${s.name} [ID: ${s.id}]`).join(', ')}
Games: ${sampledGames.map(g => `${g.name} [ID: ${g.id}]`).join(', ')}
  `.trim();

  const prompt = `
You are an expert media curator AI. I will give you a list of media the user has completed and their ratings, and a list of their "Plan to Watch" backlog.
Based on their completed items and high ratings, pick EXACTLY ONE item from their Plan to Watch backlog that they should start today.

Completed items & Ratings:
${completedText || 'No completed items yet.'}

Plan to Watch Backlog:
${backlogText}

Respond ONLY with a valid JSON object matching this schema, nothing else:
{
  "id": "The database ID of the selected item from the backlog text",
  "type": "MOVIE" | "SHOW" | "GAME",
  "pitch": "A highly personalized 2-sentence pitch explaining exactly why they will love this based on their highly rated completed items."
}
`;

  try {
    const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });

    let text = '';
    let retries = 0;
    while (!text && retries < 4) {
      const response = await generateText({
        model: groq('openai/gpt-oss-20b'),
        prompt,
        temperature: 0.7 + retries * 0.1,
      });
      text = response.text.trim();
      retries++;
      if (!text) {
        console.warn(`gpt-oss-20b returned empty string for DailyPick (retry ${retries})...`);
      }
    }

    const cleanJson = text
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();

    const parsed = JSON.parse(cleanJson || '{}');

    if (!parsed.id || !parsed.type || !parsed.pitch) {
      console.error('Invalid Groq response format:', parsed, 'Raw text:', text);
      return {
        status: 'error',
        message: 'AI returned an invalid response format. Check Vercel logs.',
      };
    }

    const newPick = await prisma.dailyPick.create({
      data: {
        userId,
        date: dateString,
        mediaId: String(parsed.id),
        mediaType: parsed.type as MediaType,
        pitch: parsed.pitch,
      },
    });

    return { status: 'ok', pick: newPick };
  } catch (error: any) {
    console.error('Error generating daily pick:', error);
    return { status: 'error', message: error?.message || 'Unknown error' };
  }
}

export async function resolveDailyPickDetails(pick: DailyPick): Promise<DailyPickDetails | null> {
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
      mediaImage = toImageUrl(CommonMethods.getTheMovieDbImage(imgPath));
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
      mediaImage = toImageUrl(CommonMethods.getTheMovieDbImage(imgPath));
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
      mediaImage = toImageUrl(CommonMethods.getIgdbImage(imgPath));
      mediaLink = `/game/${media.id}`;
    }
  }

  if (!mediaTitle) return null;

  return {
    title: mediaTitle,
    image: mediaImage,
    link: mediaLink,
    pitch: pick.pitch,
    mediaType: pick.mediaType,
  };
}
