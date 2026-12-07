import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { fill: _fill, priority: _priority, alt = '', src = '', ...rest } = props;
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt={String(alt)} src={String(src)} {...rest} />;
  },
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ 'id-name': '12345-sample-game' }),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'test-user' } }, status: 'authenticated' }),
}));

vi.mock('@/components/UserMediaProvider', () => ({
  useUserMedia: () => ({
    userMovies: [],
    userShows: [],
    userGames: [],
    isLoading: false,
    mutateUserMediaCache: vi.fn(),
    getUserMediaCache: vi.fn(),
  }),
}));

vi.mock('@/app/actions/media', () => ({
  addGame: vi.fn(),
  updateGame: vi.fn(),
  deleteGame: vi.fn(),
  addShow: vi.fn(),
  updateShow: vi.fn(),
  deleteShow: vi.fn(),
  startShowRewatch: vi.fn(),
}));

vi.mock('@/components/Reviews/ReviewSection', () => ({
  default: () => <div data-testid='reviews-mock' />,
}));

vi.mock('@/components/Media/WatchProviders', () => ({
  default: () => <div data-testid='watch-providers-mock' />,
}));

vi.mock('@/components/Media/TrailerModal', () => ({
  WatchTrailerButton: () => null,
}));

vi.mock('@/components/Collections/AddToCollectionModal', () => ({
  default: () => null,
}));

vi.mock('@/components/Notifications/RecommendModal', () => ({
  default: () => null,
}));

vi.mock('@/components/MyMedia/PersonalDetailsModal', () => ({
  default: () => null,
}));

vi.mock('@/components/Media/ShareModal', () => ({
  default: () => null,
}));

vi.mock('@/components/HorizontalScroller/EpisodeDetails/EpisodeDetailsHorizontalScroller', () => ({
  default: () => null,
}));

import GameDetailsClient from '@/app/game/[id-name]/GameDetailsClient';
import ShowDetailsClient from '@/app/show/[id-name]/ShowDetailsClient';

describe('GameDetailsClient null-safety (ANIMEDIA-3Z)', () => {
  it('renders an unavailable message when gameDetails is null', () => {
    render(
      <GameDetailsClient
        gameDetailsData={{ gameDetails: null }}
        gamePlatformsData={{ gamePlatforms: [] }}
        gameCompanyData={{ gameCompany: null }}
        gameThemesData={{ gameThemes: [] }}
        gameGenresData={{ gameGenres: [] }}
        previewsNode={null}
        relatedNode={null}
      />
    );

    expect(screen.getByText('Game details are currently unavailable.')).toBeInTheDocument();
  });

  it('renders an unavailable message when gameDetails.results is empty', () => {
    render(
      <GameDetailsClient
        gameDetailsData={{ gameDetails: { results: [] } }}
        gamePlatformsData={{ gamePlatforms: [] }}
        gameCompanyData={{ gameCompany: [] }}
        gameThemesData={{ gameThemes: [] }}
        gameGenresData={{ gameGenres: [] }}
        previewsNode={null}
        relatedNode={null}
      />
    );

    expect(screen.getByText('Game details are currently unavailable.')).toBeInTheDocument();
  });
});

describe('ShowDetailsClient storage resilience (ANIMEDIA-43)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('falls back safely when localStorage throws SecurityError in restricted browsers', () => {
    const securityErr = new DOMException('The operation is insecure.', 'SecurityError');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw securityErr;
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw securityErr;
    });

    const sampleShow = {
      id: 99999,
      name: 'Synthetic Test Show',
      poster_path: '/sample-poster.jpg',
      backdrop_path: null,
      number_of_episodes: 12,
      number_of_seasons: 1,
      seasons: [],
      genres: [],
      overview: 'Synthetic overview for testing storage restriction resilience.',
    };

    render(
      <ShowDetailsClient
        showDetailsData={{ showDetails: sampleShow }}
        castNode={null}
        relatedNode={null}
      />
    );

    expect(screen.getByRole('heading', { name: 'Synthetic Test Show' })).toBeInTheDocument();
    expect(screen.getByText('Ep:')).toBeInTheDocument();
    expect(screen.queryByText('S:')).not.toBeInTheDocument();

    const toggleBtn = screen.getByTitle('Toggle Episode Display Mode');
    fireEvent.click(toggleBtn);
    expect(screen.getByText('S:')).toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(screen.queryByText('S:')).not.toBeInTheDocument();
  });
});
