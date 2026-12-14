import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import { getOrCreateDailyPick, resolveDailyPickDetails } from '@/lib/dailyPick';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ status: 'unauthorized' }, { status: 401 });
  }

  const result = await getOrCreateDailyPick(session.user.id);

  if (result.status !== 'ok') {
    return NextResponse.json(result);
  }

  const details = await resolveDailyPickDetails(result.pick);
  if (!details) {
    return NextResponse.json({ status: 'empty' });
  }

  return NextResponse.json({ status: 'ok', details });
}
