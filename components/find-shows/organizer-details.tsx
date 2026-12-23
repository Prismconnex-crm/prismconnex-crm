import type { ReactNode } from 'react';
import { Building2, ExternalLink, Globe2, Linkedin, Mail, MapPin, MessageSquare, Phone } from 'lucide-react';
import { FallbackImage } from '@/components/find-shows/fallback-image';
import { telHref, type OrganizerDetails as Organizer } from '@/lib/find-shows/organizers';

const linkClass =
  'font-medium text-slate-700 underline-offset-4 transition-colors hover:text-indigo-600 hover:underline dark:text-slate-200 dark:hover:text-indigo-400';

function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 shrink-0 text-indigo-500 [&>svg]:size-4" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 break-words">{children}</div>
    </li>
  );
}

function ExternalRow({ icon, href, children }: { icon: ReactNode; href: string; children: ReactNode }) {
  return (
    <Row icon={icon}>
      <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {children}
        <ExternalLink className="ml-1.5 inline size-3 align-baseline opacity-60" aria-hidden="true" />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </Row>
  );
}

/** The organizer block of the event card. A field with no verified value renders nothing. */
export function OrganizerDetails({ organizer }: { organizer: Organizer }) {
  const { name, logo, office, phone, email, website, linkedin, contactPage } = organizer;
  const hasDetails = Boolean(office || phone || email || website || linkedin || contactPage);

  return (
    <section aria-labelledby="organizer-details-heading">
      <h2
        id="organizer-details-heading"
        className="text-xs font-bold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400"
      >
        Organizer Details
      </h2>

      <div className="mt-3 flex items-center gap-3">
        <div className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200/70 bg-white text-slate-500 dark:border-white/[0.08] dark:bg-[#0b1120] dark:text-slate-400">
          {/* The icon sits behind the logo, so it shows when there is none or it fails to load. */}
          <Building2 className="size-5" aria-hidden="true" />
          {logo && (
            <FallbackImage
              sources={[logo]}
              alt={`${name} logo`}
              className="absolute inset-0 size-full bg-white object-contain p-1.5"
            />
          )}
        </div>
        <p className="min-w-0 break-words text-base font-semibold leading-snug text-slate-900 dark:text-white">{name}</p>
      </div>

      {hasDetails && (
        <ul className="mt-4 space-y-3">
          {office && (
            <Row icon={<MapPin />}>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Organizer&apos;s office</p>
              <address className="mt-0.5 not-italic leading-relaxed">
                {office.street}
                <br />
                {[office.city, office.postcode].filter(Boolean).join(' ')}
                <br />
                {office.country}
              </address>
            </Row>
          )}
          {phone && (
            <Row icon={<Phone />}>
              <a href={telHref(phone)} className={linkClass}>
                {phone}
              </a>
            </Row>
          )}
          {email && (
            <Row icon={<Mail />}>
              <a href={`mailto:${email}`} className={linkClass}>
                {email}
              </a>
            </Row>
          )}
          {website && (
            <ExternalRow icon={<Globe2 />} href={website}>
              {new URL(website).hostname.replace(/^www\./, '')}
            </ExternalRow>
          )}
          {contactPage && (
            <ExternalRow icon={<MessageSquare />} href={contactPage}>
              Contact page
            </ExternalRow>
          )}
          {linkedin && (
            <ExternalRow icon={<Linkedin />} href={linkedin}>
              LinkedIn
            </ExternalRow>
          )}
        </ul>
      )}
    </section>
  );
}
