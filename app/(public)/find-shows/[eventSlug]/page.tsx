import { Suspense } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, CalendarDays, Clock, MapPin, Users, Store, Building2, ExternalLink } from 'lucide-react';
import { getFindShowDetail, getFindShowOfficialWebsite, getFindShowRegisterUrl } from '@/lib/find-shows/eventseye';
import { findShowEventsBySlug } from '@/lib/find-shows/catalog';
import { resolveEventTiming } from '@/lib/find-shows/event-timing-resolver';
import type { FindShowDetail, FindShowEvent } from '@/types/find-shows';
import { getFindShowAvatarUrl } from '@/lib/find-shows/presentation';
import { EventHeroBackground, EventHeroGradient, EventHeroIntrinsicArtwork } from '@/components/find-shows/event-hero-background';
import { getFindShowCardCover } from '@/lib/find-shows/card-image-registry';
import { TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EventAbout, EventAboutFromWebsite } from '@/components/find-shows/event-about';
import { EventTabs } from '@/components/find-shows/event-tabs';
import { EventRegistrationDialog } from '@/components/find-shows/event-registration-dialog';
import { ExhibitorsDirectoryPanel } from '@/components/find-shows/exhibitors-directory-panel';
import { FloorPlanPanel } from '@/components/find-shows/floor-plan-panel';
import { OrganizerDetails } from '@/components/find-shows/organizer-details';
import { getEventOrganizer } from '@/lib/find-shows/organizers';
import { HowToReachPanel, NearbyHotelsPanel } from '@/components/find-shows/how-to-reach-panel';

export default async function FindShowDetailRoute({
  params,
  searchParams,
}: {
  params: { eventSlug: string };
  searchParams?: { tab?: string | string[] };
}) {
  const event = findShowEventsBySlug[params.eventSlug];

  if (!event) {
    notFound();
  }

  const detail = await getFindShowDetail(event.slug);
  const registerUrl = getFindShowRegisterUrl(detail, event);
  const officialWebsite = getFindShowOfficialWebsite(detail, event);
  const organizer = getEventOrganizer(event);
  
  const logoUrl = detail.logoUrl ?? getFindShowAvatarUrl(event.name);
  const cover = getFindShowCardCover(event.slug);
  const intrinsicCover = cover?.status === 'image' && cover.heroLayout === 'intrinsic' ? cover : null;

  const heroTitle = (
    <div className="flex items-end gap-4">
      <div className="relative size-16 shrink-0 overflow-hidden rounded-full border border-white/25 bg-white shadow-lg">
        {/* Inset 15% so a wide wordmark fits the circle unclipped. */}
        <div className="absolute inset-[15%]">
          <Image
            src={logoUrl}
            alt={`${event.name} logo`}
            fill
            sizes="64px"
            className="object-contain"
          />
        </div>
      </div>
      <div>
        <h1 className="text-3xl font-black tracking-tight text-white md:text-4xl">
          {event.name}
        </h1>
      </div>
    </div>
  );

  return (
    <div className="px-5 py-12 md:px-8 md:py-16">
      <div className="mx-auto max-w-5xl">
        <Link
          href="/find-shows"
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
        >
          <ArrowLeft className="size-4" />
          Back to Find Shows
        </Link>

        <div className="mt-6 rounded-[32px] border border-slate-200/70 bg-white/90 shadow-[0_24px_70px_rgba(15,23,42,0.12)] dark:border-white/[0.08] dark:bg-[#0f1729]/90 dark:shadow-[0_24px_70px_rgba(0,0,0,0.36)]">
          {/* The banner clips its own corners: overflow-hidden on the outer card
              would make it a scroll container and stop the snapshot card sticking. */}
          {intrinsicCover ? (
            // Artwork shown whole at its own aspect ratio with the title below
            // it: the hero grows to fit rather than shrinking the artwork.
            <div className="relative overflow-hidden rounded-t-[31px]">
              <EventHeroIntrinsicArtwork cover={intrinsicCover} eventName={event.name} />
              <div className="relative p-6 md:p-8">{heroTitle}</div>
            </div>
          ) : (
          <div className="relative h-72 overflow-hidden rounded-t-[31px]">
            {/* Streams in: the gradient paints first, so an official site being
                slow never holds up the page. */}
            <Suspense fallback={<EventHeroGradient slug={event.slug} />}>
              <EventHeroBackground
                slug={event.slug}
                website={registerUrl}
                eventName={event.name}
              />
            </Suspense>
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-900/40 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6 md:p-8">{heroTitle}</div>
          </div>
          )}

          <div className="grid grid-cols-1 gap-8 px-6 py-8 md:grid-cols-[1.2fr_0.8fr] md:items-start md:px-8">
            
            {/* Left Column: Tabs Content. min-w-0 keeps the grid column at the
                card's width so the tab row scrolls rather than widening it. */}
            <div className="min-w-0">
              {/* ?tab=exhibitors reopens the Exhibitors tab: how a visitor asked to sign in for an exhibitor's details returns to it. */}
              <EventTabs initialTab={searchParams?.tab === 'exhibitors' ? 'exhibitors' : 'about'} className="w-full">
                {/* Five tabs are wider than a phone: the row wraps onto a second line
                    there, so every tab stays visible and nothing overflows the card. */}
                <TabsList className="mb-6 h-auto w-full flex-wrap justify-start rounded-3xl bg-slate-100 dark:bg-white/[0.04]">
                  <TabsTrigger 
                    value="about" 
                    className="whitespace-nowrap rounded-full px-3.5 transition-all data-[state=active]:bg-white data-[state=active]:shadow-sm dark:data-[state=active]:bg-[#1e293b] sm:px-4"
                  >
                    About
                  </TabsTrigger>
                  <TabsTrigger 
                    value="exhibitors" 
                    className="whitespace-nowrap rounded-full px-3.5 transition-all data-[state=active]:bg-white data-[state=active]:shadow-sm dark:data-[state=active]:bg-[#1e293b] sm:px-4"
                  >
                    Exhibitors
                  </TabsTrigger>
                  <TabsTrigger
                    value="floor-plan"
                    className="whitespace-nowrap rounded-full px-3.5 transition-all data-[state=active]:bg-white data-[state=active]:shadow-sm dark:data-[state=active]:bg-[#1e293b] sm:px-4"
                  >
                    Floor Plan
                  </TabsTrigger>
                  <TabsTrigger
                    value="how-to-reach" 
                    className="whitespace-nowrap rounded-full px-3.5 transition-all data-[state=active]:bg-white data-[state=active]:shadow-sm dark:data-[state=active]:bg-[#1e293b] sm:px-4"
                  >
                    How to Reach
                  </TabsTrigger>
                  <TabsTrigger
                    value="nearby-hotels"
                    className="whitespace-nowrap rounded-full px-3.5 transition-all data-[state=active]:bg-white data-[state=active]:shadow-sm dark:data-[state=active]:bg-[#1e293b] sm:px-4"
                  >
                    Nearby Hotels
                  </TabsTrigger>
                </TabsList>
                
                <TabsContent value="about">
                  {/* What the listing says paints first; the official website's details stream in, so a slow site never holds up the page. */}
                  <Suspense fallback={<EventAbout event={event} description={detail.description} facts={detail} website={officialWebsite} loading={Boolean(officialWebsite)} />}>
                    <EventAboutFromWebsite event={event} description={detail.description} facts={detail} website={officialWebsite} />
                  </Suspense>
                </TabsContent>
                
                <TabsContent value="exhibitors">
                  <ExhibitorsDirectoryPanel
                    slug={event.slug}
                    fallbackCount={detail.exhibitorCount}
                    officialWebsite={officialWebsite}
                  />
                </TabsContent>

                <TabsContent value="floor-plan">
                  <FloorPlanPanel slug={event.slug} eventName={event.name} editionDate={event.displayDate} />
                </TabsContent>

                <TabsContent value="how-to-reach">
                  <HowToReachPanel slug={event.slug} />
                </TabsContent>

                <TabsContent value="nearby-hotels">
                  <NearbyHotelsPanel slug={event.slug} />
                </TabsContent>
              </EventTabs>
            </div>

            {/* Right Column: Event Snapshot. Sized to its own content (items-start) so the
                Register button never moves when a tab's content changes height; from md up it
                sticks below the 72px navbar, capped to the viewport so the button stays visible. */}
            <div className="flex flex-col rounded-3xl md:sticky md:top-24 md:max-h-[calc(100vh-7.5rem)] border border-slate-200/70 bg-slate-50/90 p-6 dark:border-white/[0.08] dark:bg-white/[0.04]">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
                Event Date
              </p>
              
              <div className="mb-8 mt-5 min-h-0 space-y-6 text-sm md:overflow-y-auto text-slate-700 dark:text-slate-200">
                <div className="flex items-start gap-3">
                  <CalendarDays className="mt-0.5 size-5 shrink-0 text-indigo-500" />
                  <span className="font-semibold text-slate-900 dark:text-white text-base">{event.displayDate}</span>
                </div>

                {/* Verified official clock times only; renders nothing otherwise. Streams in so a slow official site never holds up the page. */}
                <Suspense fallback={null}>
                  <EventTimingDetails event={event} detail={detail} />
                </Suspense>
                
                <div className="flex items-start gap-3">
                  <Building2 className="mt-0.5 size-5 shrink-0 text-emerald-500" />
                  <div>
                    <span className="block font-semibold text-slate-900 dark:text-white text-base">
                      {event.venue}
                    </span>
                    <span className="mt-1 flex text-slate-500 dark:text-slate-400">
                      {detail.fullVenueAddress ?? `${event.city}, ${event.country}`}
                    </span>
                  </div>
                </div>

                {(detail.visitorCount || detail.exhibitorCount) && (
                  <div className="grid grid-cols-2 gap-4 rounded-2xl bg-white p-4 shadow-sm border border-slate-200/50 dark:bg-[#0b1120] dark:border-white/[0.06]">
                    {detail.visitorCount && (
                       <div>
                         <p className="text-xs font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">Visitors</p>
                         <p className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
                           <Users className="size-4 text-amber-500" />
                           {detail.visitorCount.toLocaleString()}
                         </p>
                       </div>
                    )}
                    {detail.exhibitorCount && (
                       <div>
                         <p className="text-xs font-semibold uppercase text-slate-500 dark:text-slate-400 mb-1">Exhibitors</p>
                         <p className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
                           <Store className="size-4 text-violet-500" />
                           {detail.exhibitorCount.toLocaleString()}
                         </p>
                       </div>
                    )}
                  </div>
                )}
                
                {organizer && (
                  <div className="border-t border-slate-200/60 pt-6 dark:border-white/[0.08]">
                    <OrganizerDetails organizer={organizer} />
                  </div>
                )}
              </div>

              {/* Action Button Area */}
              <div className="mt-auto shrink-0 pt-6 border-t border-slate-200/60 dark:border-white/[0.08]">
                <EventRegistrationDialog registerUrl={registerUrl} eventName={event.name} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Event Start Time / Event End Time — shown only for a verified official time of this edition. */
async function EventTimingDetails({ event, detail }: { event: FindShowEvent; detail: FindShowDetail }) {
  // A failure while reading an official site must never break the event page: show no times instead.
  const timing = await resolveEventTiming(event, detail).catch(() => null);
  if (!timing || timing.status !== 'VERIFIED_TIME' || (!timing.formattedStartTime && !timing.formattedEndTime)) {
    return null;
  }

  return (
    <div className="space-y-4">
      {timing.formattedStartTime && (
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
            Event Start Time
          </p>
          <div className="mt-2 flex items-start gap-3">
            <Clock className="mt-0.5 size-5 shrink-0 text-indigo-500" />
            <span className="font-semibold text-slate-900 dark:text-white text-base">
              {timing.formattedStartTime}
            </span>
          </div>
        </div>
      )}
      {timing.formattedEndTime && (
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
            Event End Time
          </p>
          <div className="mt-2 flex items-start gap-3">
            <Clock className="mt-0.5 size-5 shrink-0 text-indigo-500" />
            <span className="font-semibold text-slate-900 dark:text-white text-base">
              {timing.formattedEndTime}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
