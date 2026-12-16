import type { Metadata } from 'next';
import { FindShowsPage } from '@/components/find-shows/find-shows-page';
import {
  findShowCategoryOptions,
  findShowCountryOptions,
  findShowEvents,
  findShowStats,
} from '@/lib/find-shows/catalog';
import { toPublicFindShowEvents } from '@/lib/find-shows/public-events';

export const metadata: Metadata = {
  title: 'Find Trade Shows | Prismconnex',
  description:
    'Browse worldwide trade shows, filter by category or month, and view live Eventseye media with resilient fallbacks.',
};

const publicEvents = toPublicFindShowEvents(findShowEvents);

export default function FindShowsRoute() {
  return (
    <FindShowsPage
      events={publicEvents}
      categories={findShowCategoryOptions}
      stats={{
        totalEvents: findShowStats.totalEvents,
        countries: findShowCountryOptions.length,
        years: findShowStats.years,
      }}
    />
  );
}
