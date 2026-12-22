import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findShowEvents } from '@/lib/find-shows/catalog';
import { getFindShowOfficialWebsite } from '@/lib/find-shows/eventseye';
import { EXHIBITORS_UNAVAILABLE, exhibitorsPanelView } from '@/lib/find-shows/exhibitors-panel-view';
import type { ExhibitorCard, ExhibitorDirectory, ExhibitorStatus } from '@/lib/find-shows/exhibitors';

const card = (id: string, name: string) => ({ id, name, booths: [] }) as unknown as ExhibitorCard;

const directory = (status: ExhibitorStatus, overrides: Partial<ExhibitorDirectory> = {}): ExhibitorDirectory => ({
  status,
  source: null,
  exhibitors: [],
  reason: '',
  checkedAt: '2026-10-24T00:00:00.000Z',
  rejected: [],
  ...overrides,
});

const ready = (value: ExhibitorDirectory) => ({ status: 'ready' as const, directory: value });

describe('Exhibitors tab view', () => {
  it('while loading shows only the skeleton, with no count even when the catalog has one', () => {
    expect(exhibitorsPanelView({ status: 'loading' }, null)).toEqual({ count: null, body: 'loading' });
    expect(exhibitorsPanelView({ status: 'loading' }, 420)).toEqual({ count: null, body: 'loading' });
  });

  it('a list with exhibitors shows them and their count', () => {
    const list = directory('VERIFIED_LIST', { exhibitors: [card('a', 'Acme GmbH'), card('b', 'Bosch')] });
    expect(exhibitorsPanelView(ready(list), null)).toEqual({ count: 2, body: 'list' });
    expect(exhibitorsPanelView(ready({ ...list, total: 900 }), 5)).toEqual({ count: 900, body: 'list' });
  });

  it('a confirmed-empty answer is the empty state, without a placeholder count', () => {
    for (const status of ['NO_VERIFIED_DIRECTORY', 'VERIFIED_EMPTY_DIRECTORY', 'VERIFIED_LIST'] as const) {
      expect(exhibitorsPanelView(ready(directory(status)), null)).toEqual({ count: null, body: 'empty' });
      expect(exhibitorsPanelView(ready(directory(status)), 0)).toEqual({ count: null, body: 'empty' });
    }
  });

  it('a failed request is its own state, never the empty state, and has no placeholder count', () => {
    expect(exhibitorsPanelView({ status: 'error' }, null)).toEqual({ count: null, body: 'failed' });
    expect(exhibitorsPanelView({ status: 'error' }, 0)).toEqual({ count: null, body: 'failed' });
    expect(exhibitorsPanelView(ready(directory('DISCOVERY_INCOMPLETE')), null)).toEqual({ count: null, body: 'failed' });
  });

  it('the fallback uses the exact wording', () => {
    expect(EXHIBITORS_UNAVAILABLE).toEqual({
      title: 'Exhibitor List Currently Unavailable',
      description: 'Please contact the event organizer directly for more information.',
      action: 'Visit Official Event Website',
    });
  });

  it('the panel shows the fallback for failed and empty answers alike, with no "Try again" and never "TBA"', () => {
    const source = readFileSync(resolve(__dirname, '../../components/find-shows/exhibitors-directory-panel.tsx'), 'utf8');
    expect(source).not.toMatch(/TBA|Try again|finish checking/);
    expect(source).toMatch(/view\.body === 'failed' \|\| view\.body === 'empty' \? <ExhibitorsUnavailable/);
  });
});

describe('official event website for the fallback', () => {
  const site = (detail: string | null, event = '') => getFindShowOfficialWebsite({ website: detail }, { website: event });

  it('uses the listing contact website, else the catalog website', () => {
    expect(site('https://www.bettshow.com/', 'http://old.example')).toBe('https://www.bettshow.com/');
    expect(site(null, 'http://www.bettshow.com')).toBe('http://www.bettshow.com/');
  });

  it('is null rather than a listing page, a mail link or a broken address', () => {
    expect(site(null, '')).toBeNull();
    for (const value of ['https://www.eventseye.com/fairs/f-x-1.html', 'mailto:a@b.com', 'javascript:alert(1)', 'http://v', 'http://whttps://accountex.ca', 'http://Fiera di San Martino']) {
      expect(site(value, value)).toBeNull();
    }
  });

  it('gives every catalog event its own website or none, never EventsEye', () => {
    const missing = findShowEvents.filter((event) => {
      const url = site(null, event.website);
      if (url) expect(url).toMatch(/^https?:\/\/(?!(www\.)?eventseye\.com)/);
      return !url;
    });
    expect(missing.length).toBeLessThan(findShowEvents.length * 0.01);
  });
});
