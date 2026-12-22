import { existsSync } from 'fs';
import path from 'path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OrganizerDetails } from '@/components/find-shows/organizer-details';
import { findShowEvents, findShowEventsBySlug } from '@/lib/find-shows/catalog';
import { getEventOrganizer, telHref, verifiedOrganizers } from '@/lib/find-shows/organizers';

const bett = findShowEventsBySlug['bett-show-london-2027-01-20'];
const render = (event: { organizer: string; website: string }) =>
  renderToStaticMarkup(createElement(OrganizerDetails, { organizer: getEventOrganizer(event)! }));

describe('Find Shows organizer details', () => {
  it('BETT SHOW gets the verified Hyve details', () => {
    expect(getEventOrganizer(bett)).toMatchObject({
      name: 'Hyve Group Limited',
      office: { street: '2 Kingdom Street', city: 'London', postcode: 'W2 6JG', country: 'United Kingdom' },
      phone: '+44 20 3545 9400',
      email: null,
    });
  });

  it('reuses them for another show Hyve lists as its own', () => {
    expect(getEventOrganizer({ organizer: 'Hyve Group Plc', website: 'http://asia.bettshow.com' })).toEqual(
      getEventOrganizer(bett)
    );
  });

  it('needs both the organizer name and the event site to match', () => {
    const nameOnly = { name: 'Hyve Group Plc', phone: null, office: null, website: null };
    expect(getEventOrganizer({ organizer: 'Hyve Group Plc', website: 'http://www.testing-control.ru/en-GB' })).toMatchObject(nameOnly);
    expect(getEventOrganizer({ organizer: 'Hyve Group Plc', website: 'http://notbettshow.com' })).toMatchObject(nameOnly);
    expect(getEventOrganizer({ organizer: 'Hyve Group Plc', website: '' })).toMatchObject(nameOnly);
    expect(getEventOrganizer({ organizer: 'Someone Else', website: 'http://www.bettshow.com' })).toMatchObject({
      name: 'Someone Else',
      phone: null,
    });
  });

  it('resolves every catalog event without inventing details', () => {
    for (const event of findShowEvents) {
      const organizer = getEventOrganizer(event);
      if (!event.organizer.trim()) expect(organizer).toBeNull();
      else if (!organizer!.website) expect(organizer!.name).toBe(event.organizer.trim());
    }
  });

  it('registry entries cite an official source for every published value', () => {
    for (const organizer of verifiedOrganizers) {
      for (const field of ['name', 'logo', 'office', 'phone', 'email', 'website', 'linkedin', 'contactPage'] as const) {
        if (organizer[field]) expect(organizer.sources[field], `${organizer.id}.${field}`).toMatch(/^https?:\/\//);
      }
      expect(JSON.stringify(organizer.sources)).not.toMatch(/eventseye/i);
      if (organizer.logo) expect(existsSync(path.join(process.cwd(), 'public', organizer.logo))).toBe(true);
    }
  });

  it('renders tel and new-tab links, and leaves out what is not published', () => {
    const html = render(bett);
    expect(html).toContain('href="tel:+442035459400"');
    expect(html.match(/target="_blank" rel="noopener noreferrer"/g)).toHaveLength(3);
    expect(html).toContain('Organizer&#x27;s office');
    expect(html).not.toContain('mailto:');

    const unverified = render({ organizer: 'Someone Else', website: '' });
    expect(unverified).toContain('Someone Else');
    expect(unverified).not.toMatch(/<a |<li|<img/);
  });

  it('renders a published email as a mailto link', () => {
    const organizer = { ...getEventOrganizer(bett)!, email: 'hello@example.com' };
    expect(renderToStaticMarkup(createElement(OrganizerDetails, { organizer }))).toContain('href="mailto:hello@example.com"');
  });

  it('builds tel links from formatted numbers', () => {
    expect(telHref('+55 (11) 3042 7784')).toBe('tel:+551130427784');
  });
});
