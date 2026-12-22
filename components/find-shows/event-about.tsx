import type { ReactNode } from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { aboutContent, hasOfficialAbout, type AboutItem, type ListingFacts } from '@/lib/find-shows/event-about';
import type { AboutDiscovery } from '@/lib/find-shows/event-about-discovery';
import { resolveEventAbout } from '@/lib/find-shows/event-about-resolver';
import type { FindShowEvent } from '@/types/find-shows';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-slate-200/70 pt-6 first:border-t-0 first:pt-0 dark:border-white/[0.08]">
      <h2 className="text-base font-bold text-slate-900 dark:text-white">{title}</h2>
      {children}
    </section>
  );
}

function Tags({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li
          key={item}
          className="max-w-full break-words rounded-full border border-indigo-200/70 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 dark:border-indigo-400/20 dark:bg-indigo-500/10 dark:text-indigo-300"
        >
          {item}
        </li>
      ))}
    </ul>
  );
}

function Bullets({ items }: { items: AboutItem[] }) {
  return (
    <ul className="list-disc space-y-3 pl-5 text-sm leading-relaxed text-slate-600 marker:text-indigo-500 dark:text-slate-300">
      {items.map((item) => (
        <li key={item.title} className="break-words pl-1">
          <span className="font-semibold text-slate-900 dark:text-white">{item.title}</span>
          {item.text ? <span className="mt-0.5 block">{item.text}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Entries the website explains keep their explanation; bare names read best as tags. */
const NamesOrBullets = ({ items }: { items: AboutItem[] }) =>
  items.some((item) => item.text) ? <Bullets items={items} /> : <Tags items={items.map((item) => item.title)} />;

type Props = { event: FindShowEvent; description: string | null; website: string | null; facts?: ListingFacts };

/** The About tab. Every section stands on the listing or the official website, and is left out when neither says anything. */
export function EventAbout({ event, description, website, facts, official = null, loading = false }: Props & { official?: AboutDiscovery | null; loading?: boolean }) {
  // The stored website description waits until the website is known to be this event's.
  const own = loading || official?.otherEvent ? { ...event, webDescription: '' } : event;
  const about = aboutContent(own, description, official?.about ?? null, facts);
  return (
    <div className="space-y-6">
      {about.overview.length ? (
        <Section title="About the Event">
          <div className="space-y-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
            {about.overview.map((text) => (
              <p key={text} className="break-words">
                {text}
              </p>
            ))}
          </div>
        </Section>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-300/80 p-8 text-center dark:border-white/[0.12]">
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">No description provided for this event.</p>
        </div>
      )}
      {about.highlights.length ? (
        <Section title="Key Highlights">
          <Bullets items={about.highlights} />
        </Section>
      ) : null}
      {about.audience.length ? (
        <Section title="Who Should Attend">
          <NamesOrBullets items={about.audience} />
        </Section>
      ) : null}
      {about.sectors.length ? (
        <Section title="Industries & Sectors">
          <Tags items={about.sectors} />
        </Section>
      ) : null}
      {about.types.length ? (
        <Section title="Event Type">
          <Tags items={about.types} />
        </Section>
      ) : null}
      {about.topics.length ? (
        <Section title="Main Topics & Technologies">
          <NamesOrBullets items={about.topics} />
        </Section>
      ) : null}
      {about.networking.length ? (
        <Section title="Networking & Business Opportunities">
          <Bullets items={about.networking} />
        </Section>
      ) : null}
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Checking the official website for more details…
        </p>
      ) : null}
      {website ? (
        <Section title="Official Event Website">
          <a
            href={website}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex max-w-full items-center gap-1.5 text-sm font-semibold text-indigo-600 underline-offset-4 hover:underline focus:outline-none focus-visible:underline dark:text-indigo-300"
          >
            <span className="truncate">{new URL(website).hostname.replace(/^www\./, '')}</span>
            <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
          {official && hasOfficialAbout(official.about) ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Includes information published on the official event website, checked{' '}
              {new Date(official.checkedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.
            </p>
          ) : null}
        </Section>
      ) : null}
    </div>
  );
}

export async function EventAboutFromWebsite(props: Props) {
  return <EventAbout {...props} official={await resolveEventAbout(props.event.slug, props.website)} />;
}
