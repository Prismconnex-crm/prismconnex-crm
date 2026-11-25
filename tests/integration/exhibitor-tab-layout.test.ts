import { describe, expect, it } from 'vitest';
import { exhibitorTabLayout } from '@/lib/exhibitors/tab-layout';
import { DEFAULT_EXHIBITOR_TAB_CONFIG, exhibitorTabConfig, inAppViewerEventSlugs } from '@/lib/exhibitors/event-exhibitor-config';
import { findShowEventsBySlug } from '@/lib/find-shows/catalog';

const AAPEX = 'aapex-las-vegas-nv-2026-11-03';
const BETT = 'bett-show-london-2027-01-20';
const ALLES = 'alles-fur-den-gast-salzburg-2026-11-07';

describe('CRM Exhibitors tab layout', () => {
  it('BETT keeps its Companies-page profile and its published Expected total', () => {
    expect(exhibitorTabLayout(findShowEventsBySlug[BETT])).toEqual({ grid: 'bett', inAppViewer: false, expected: 316 });
  });

  it('AAPEX gets the shared event grid with the in-app website viewer', () => {
    expect(exhibitorTabLayout(findShowEventsBySlug[AAPEX])).toEqual({ grid: 'event', inAppViewer: true, expected: null });
  });

  it('ALLES FÜR DEN GAST needs no entry: it gets the defaults', () => {
    expect(findShowEventsBySlug[ALLES]).toBeDefined();
    expect(exhibitorTabConfig(ALLES)).toEqual(DEFAULT_EXHIBITOR_TAB_CONFIG);
    expect(exhibitorTabLayout(findShowEventsBySlug[ALLES])).toEqual({ grid: 'event', inAppViewer: false, expected: null });
  });

  it('every other catalog event — and any future one — gets the same shared grid, without the viewer', () => {
    const others = Object.values(findShowEventsBySlug).filter((event) => event.slug !== AAPEX && event.slug !== BETT);
    expect(others.length).toBeGreaterThan(11_000);
    const layouts = new Set(others.map((event) => JSON.stringify(exhibitorTabLayout(event))));
    expect(Array.from(layouts)).toEqual([JSON.stringify({ grid: 'event', inAppViewer: false, expected: null })]);
    expect(exhibitorTabLayout({ slug: 'some-new-show-berlin-2028-03-01' })).toEqual({ grid: 'event', inAppViewer: false, expected: null });
  });

  it("chooses the viewer by AAPEX's slug, so another AAPEX edition keeps external links", () => {
    expect(exhibitorTabLayout({ slug: 'aapex-las-vegas-nv-2027-11-02' })).toEqual({ grid: 'event', inAppViewer: false, expected: null });
    expect(inAppViewerEventSlugs()).toEqual([AAPEX]);
  });

  it('the catalog AAPEX record carries the real AAPEX details the header shows', () => {
    const event = findShowEventsBySlug[AAPEX];
    expect(event).toMatchObject({ name: 'AAPEX', startDate: '2026-11-03', organizer: 'William T. Glasgow, Inc.' });
    expect(event.venue).toMatch(/Venetian/);
  });
});
