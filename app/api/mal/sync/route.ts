import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { z } from 'zod';
import * as Sentry from '@sentry/nextjs';
import { authOptions } from '@/lib/authOptions';
import { prisma } from '@/lib/prisma';
import { MalApiError } from '@/lib/api/malClient';
import { syncMalToAnimedia } from '@/lib/services/malSync';
import logger from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const SyncMalSchema = z.object({
  username: z.string().max(200).optional(),
  mode: z.enum(['smart_merge', 'overwrite', 'add_missing']).optional().default('smart_merge'),
});

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = SyncMalSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid sync options' },
        { status: 400 }
      );
    }

    let targetUsername = parsed.data.username?.trim();
    if (!targetUsername) {
      const user = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { malUsername: true },
      });
      targetUsername = user?.malUsername?.trim() || undefined;
    }

    if (!targetUsername) {
      return NextResponse.json(
        {
          code: 'MAL_USERNAME_REQUIRED',
          error: 'Please enter your MyAnimeList username to sync.',
        },
        { status: 400 }
      );
    }

    const result = await syncMalToAnimedia(session.user.id, targetUsername, parsed.data.mode);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof MalApiError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    logger.error('Unexpected error during MAL sync', {
      error: error instanceof Error ? error.message : String(error),
    });
    Sentry.captureException(error);
    return NextResponse.json(
      { error: 'An unexpected error occurred while syncing from MyAnimeList.' },
      { status: 500 }
    );
  }
}
