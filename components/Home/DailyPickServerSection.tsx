import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import DailyPickCard from './DailyPickCard';
import { getOrCreateDailyPick } from '@/lib/dailyPick';

export default async function DailyPickServerSection() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;

  const result = await getOrCreateDailyPick(session.user.id);

  if (result.status === 'missing_key') {
    return (
      <div className='mb-12 rounded-3xl border border-red-500/30 bg-red-500/10 p-6 text-center text-red-500'>
        Error: GROQ_API_KEY is not set in this environment.
      </div>
    );
  }

  if (result.status === 'empty_backlog') {
    return (
      <div className='mb-12 rounded-3xl border border-border bg-card p-6 text-center text-muted-foreground'>
        Add some Movies, Shows, or Games to your Plan to Watch list to get a personalized AI Daily
        Pick!
      </div>
    );
  }

  if (result.status === 'error') {
    return (
      <div className='mb-12 rounded-3xl border border-red-500/30 bg-red-500/10 p-6 text-center text-red-500'>
        Error generating daily pick: {result.message}
      </div>
    );
  }

  return <DailyPickCard pick={result.pick} />;
}
