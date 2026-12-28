import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { z } from 'zod';
import { authOptions } from '@/lib/authOptions';
import { prisma } from '@/lib/prisma';
import { malClient, MalApiError } from '@/lib/api/malClient';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';

const UpdateMalSettingsSchema = z.object({
  malUsername: z.string().max(200).nullable().optional(),
});

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        malUsername: true,
        malLastSyncedAt: true,
      },
    });

    return NextResponse.json({
      malUsername: user?.malUsername ?? null,
      malLastSyncedAt: user?.malLastSyncedAt ? user.malLastSyncedAt.toISOString() : null,
      configured: Boolean(process.env.MAL_CLIENT_ID),
    });
  } catch (error) {
    logger.error('Error fetching MAL settings', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Failed to load MAL settings' }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const parsed = UpdateMalSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 });
    }

    const rawUsername = parsed.data.malUsername?.trim() ?? '';
    if (!rawUsername) {
      await prisma.user.update({
        where: { id: session.user.id },
        data: {
          malUsername: null,
          malLastSyncedAt: null,
        },
      });
      return NextResponse.json({
        malUsername: null,
        malLastSyncedAt: null,
        configured: Boolean(process.env.MAL_CLIENT_ID),
      });
    }

    const verifiedUsername = await malClient.verifyPublicUser(rawUsername);

    const existingUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { malUsername: true, malLastSyncedAt: true },
    });

    const isSameUser = existingUser?.malUsername?.toLowerCase() === verifiedUsername.toLowerCase();

    const updated = await prisma.user.update({
      where: { id: session.user.id },
      data: {
        malUsername: verifiedUsername,
        ...(isSameUser ? {} : { malLastSyncedAt: null }),
      },
      select: {
        malUsername: true,
        malLastSyncedAt: true,
      },
    });

    return NextResponse.json({
      malUsername: updated.malUsername,
      malLastSyncedAt: updated.malLastSyncedAt ? updated.malLastSyncedAt.toISOString() : null,
      configured: Boolean(process.env.MAL_CLIENT_ID),
    });
  } catch (error) {
    if (error instanceof MalApiError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    logger.error('Error updating MAL settings', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Failed to save MAL settings' }, { status: 500 });
  }
}
