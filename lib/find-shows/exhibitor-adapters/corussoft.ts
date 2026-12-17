/**
 * Corussoft "event-cloud" online guides (interlift and other fairs): the official exhibitor page embeds
 * `//og.event-cloud.com/onlineguideLauncher/launcher.js?topic=2027_interlift`, and the guide loads its list with
 * public form POSTs to `https://live.messebackend.aws.corussoft.de/webservice/search` (filterlist=entity_orga),
 * which answer XML pages of <organization> records.
 *
 * The topic names the edition ("2027_interlift" → 2027), so a guide for another year is rejected by judgeEdition.
 * Only public card fields are read — name, logo, stand. The records also carry contact persons, e-mails and
 * phone numbers; those are never read or stored. Each exhibitor opens the guide's own detail view
 * (`<page>#/detail/<name>--<id>`), so every card has a profile address of its own.
 */
import { decodeEntities, judgeEdition, type ExhibitorCard, type ExhibitorSource } from '../exhibitors';
import { Unreachable, isOk, rejected, type ExhibitorAdapter } from './types';

const LAUNCHER = /\/\/og\.event-cloud\.com\/onlineguideLauncher\/launcher\.js\?[^"'\s<>]*\btopic=([A-Za-z0-9_-]+)/gi;
const SEARCH = 'https://live.messebackend.aws.corussoft.de/webservice/search';
const PAGE_SIZE = 100;
/** 60 pages of 100: far beyond any fair's list, so a backend that never says "no more" cannot loop forever. */
const MAX_PAGES = 60;
/** The guide's placeholder picture for an exhibitor without a logo. */
const DEFAULT_LOGO = /defaultLogo\./i;

export type CorussoftLead = { pageUrl: string; topic: string };

/** "2027_interlift" → 2027: the edition the topic names, or null. */
export const corussoftYear = (topic: string) => {
  const year = topic.match(/^(20\d{2})_/)?.[1];
  return year ? Number(year) : null;
};

/** The guide's detail slug: "ACLA - WERKE GmbH" → "acla-werke-gmbh". */
export const corussoftSlug = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const attr = (tag: string, name: string) => {
  const value = tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  return value === undefined ? null : decodeEntities(value).trim();
};

/** One page of the search answer: its cards, and whether the backend says more follow. */
export function corussoftPage(xml: string, pageUrl: string): { cards: ExhibitorCard[]; total: number | null; hasMore: boolean } | null {
  const entities = xml.match(/<entities\b[^>]*>/)?.[0];
  if (!entities) return null;
  const cards: ExhibitorCard[] = [];
  for (const match of Array.from(xml.matchAll(/<organization\b([^>]*?)(?:\/>|>([\s\S]*?)<\/organization>)/g))) {
    const open = match[1];
    const body = match[2] ?? '';
    const id = attr(open, 'id');
    const name = attr(open, 'name');
    if (!id || !name) continue;
    const picture = attr(open, 'pictureURL');
    const booths = Array.from(body.matchAll(/<stand\b([^>]*)\/?>/g))
      .map((stand) => attr(stand[1], 'standName'))
      .filter((value): value is string => Boolean(value));
    cards.push({
      id,
      name,
      logoUrl: picture && !DEFAULT_LOGO.test(picture) ? picture : null,
      booths: Array.from(new Set(booths)),
      description: null,
      profileUrl: `${pageUrl.replace(/#.*$/, '')}#/detail/${corussoftSlug(name)}--${id}`,
      access: 'public',
    });
  }
  const count = attr(entities, 'count');
  return { cards, total: count && /^\d+$/.test(count) ? Number(count) : null, hasMore: attr(entities, 'hasMore') === 'true' };
}

export const corussoftAdapter: ExhibitorAdapter = {
  id: 'corussoft',
  detect(page) {
    const topics = new Set<string>();
    for (const match of Array.from(page.html.matchAll(LAUNCHER))) topics.add(match[1]);
    return Array.from(topics).map((topic) => ({
      adapter: 'corussoft' as const,
      key: `corussoft:${topic}`,
      foundOn: page.url,
      data: { pageUrl: page.url, topic } satisfies CorussoftLead,
    }));
  },

  async resolve(raw, { target, post }) {
    const lead = raw.data as CorussoftLead;
    const year = corussoftYear(lead.topic);
    if (!year) return rejected('corussoft', lead.topic, lead.pageUrl, `the online guide "${lead.topic}" does not say which year it is for`);
    const label = `${target.name} ${year}`;
    const verdict = judgeEdition(target, { label, year });
    if (!verdict.ok) return rejected('corussoft', lead.topic, lead.pageUrl, verdict.reason);

    const cards: ExhibitorCard[] = [];
    const seen = new Set<string>();
    let total: number | null = null;
    let partial = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await post(
        SEARCH,
        { topic: lead.topic, os: 'web', lang: 'en', apiVersion: '39', filterlist: 'entity_orga', startresultrow: String(page * PAGE_SIZE), numresultrows: String(PAGE_SIZE), order: 'lexic' },
        { referer: lead.pageUrl }
      );
      if (!isOk(answer.status)) {
        if (page === 0) throw new Unreachable(`HTTP ${answer.status} from ${new URL(SEARCH).host}`);
        partial = true;
        break;
      }
      const parsed = corussoftPage(answer.body, lead.pageUrl);
      if (!parsed) {
        if (page === 0) throw new Unreachable('the online guide returned an unexpected response');
        partial = true;
        break;
      }
      total ??= parsed.total;
      for (const card of parsed.cards) {
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        cards.push(card);
      }
      if (!parsed.hasMore || !parsed.cards.length) break;
      if (page === MAX_PAGES - 1) partial = true;
    }

    const source: ExhibitorSource = {
      platform: 'corussoft',
      platformLabel: 'Official exhibitor directory',
      editionLabel: label,
      directoryUrl: lead.pageUrl,
      loginUrl: null,
      foundOn: raw.foundOn,
    };
    if (!cards.length) return { kind: 'empty', source };
    return { kind: 'list', source, exhibitors: cards, total, partial: partial || (total !== null && cards.length < total) };
  },
};
