/**
 * Corussoft event-cloud online guides (lib/find-shows/exhibitor-adapters/corussoft.ts), offline.
 *
 * PAGE is the launcher line of https://www.interlift.de/en/exhibitor-search; ANSWER_* follow the shape of the
 * guide's live search answer (fetched 2026-12-01) with two of its records each. The contact-person elements
 * are replaced by placeholders: the adapter must never read them, and the test checks no card carries them.
 */
import { describe, expect, it } from 'vitest';
import { corussoftAdapter, corussoftPage, corussoftSlug, corussoftYear } from '@/lib/find-shows/exhibitor-adapters/corussoft';
import type { AdapterContext } from '@/lib/find-shows/exhibitor-adapters/types';
import type { Poster } from '@/lib/find-shows/exhibitor-adapters/http';
import type { EditionTarget } from '@/lib/find-shows/exhibitors';

const PAGE_URL = 'https://www.interlift.de/en/exhibitor-search';
const PAGE = `<div class="frame frame-default frame-type-html design-0 "><div id="onlineGuide"></div><script type="text/javascript" src="//og.event-cloud.com/onlineguideLauncher/launcher.js?topic=2027_interlift&lang=en&environment=live"></script><div class="clearer"></div>`;

const org = (id: string, name: string, stand: string, hall: string, logo = 'logo_930bcbb9480db65788bffa515927114f_0defaultLogo.png') =>
  `<organization id="${id}" orderkey="${name.toLowerCase()}" initials="${name[0]}" email="placeholder@example.invalid" name="${name}" countryCode="DE" country="Germany" city="City" basisPremium="NONE" pictureURL="https://static.event-cloud.com/2027_interlift/organizationImages/${logo}"><stands><stand hallNr="${hall}" standNr="${hall}__${stand}" type="MAIN" hallName="Hall ${hall}" hallNameShort="hall ${hall}" standName="Hall ${hall} | ${stand}" standNameShort="${stand}"/></stands><contacts><contactPerson firstName="Placeholder" lastName="Person" phone="+00-0" email="person@example.invalid"/></contacts></organization>`;

const ANSWER_1 = `<?xml version='1.0' encoding='UTF-8'?><result><entities count="4" countIsExact="true" hasMore="true" startIndex="0" pageSize="2" nextStartIndex="2" pageEntityCount="2">${org('143865', '2N Telekomunikace a.s.', 'E201', '3')}${org('143913', 'ACLA - WERKE GmbH', 'C301', '4', 'acla.png')}</entities></result>`;
const ANSWER_2 = `<?xml version='1.0' encoding='UTF-8'?><result><entities count="4" countIsExact="true" hasMore="false" startIndex="2" pageSize="2" pageEntityCount="2">${org('143743', 'AH&amp;MET Asansor SAN. VE TIC. LTD. STI.', 'B400', '3A')}${org('144062', 'AKAR ASANSOR Motor Makina San. Ltd. Sti.', 'D112', '1')}</entities></result>`;

const INTERLIFT: EditionTarget = { name: 'INTERLIFT', startDate: '2027-10-12', city: 'Nuremberg', website: 'https://www.interlift.de' };

function context(target: EditionTarget, answers: string[]): { ctx: AdapterContext; forms: Record<string, string>[] } {
  const forms: Record<string, string>[] = [];
  const post: Poster = async (url, form) => {
    forms.push(form);
    return { url, status: 200, body: answers[forms.length - 1] ?? answers[answers.length - 1] };
  };
  const fetcher = async () => {
    throw new Error('the adapter must not fetch');
  };
  return { ctx: { target, post, fetcher: fetcher as unknown as AdapterContext['fetcher'], site: 'interlift.de', pages: [], now: new Date('2026-12-01') }, forms };
}

describe('Corussoft online guide adapter', () => {
  it('spots the guide launcher and its topic', () => {
    const leads = corussoftAdapter.detect({ url: PAGE_URL, html: PAGE }, { site: 'interlift.de', target: INTERLIFT });
    expect(leads).toEqual([{ adapter: 'corussoft', key: 'corussoft:2027_interlift', foundOn: PAGE_URL, data: { pageUrl: PAGE_URL, topic: '2027_interlift' } }]);
    expect(corussoftYear('2027_interlift')).toBe(2027);
    expect(corussoftYear('interlift')).toBeNull();
  });

  it('reads every page into public cards: name, stand, logo, its own detail link — never the contacts', async () => {
    const [lead] = corussoftAdapter.detect({ url: PAGE_URL, html: PAGE }, { site: 'interlift.de', target: INTERLIFT });
    const { ctx, forms } = context(INTERLIFT, [ANSWER_1, ANSWER_2]);
    const result = await corussoftAdapter.resolve(lead, ctx);
    expect(result.kind).toBe('list');
    if (result.kind !== 'list') return;
    expect(forms.map((form) => [form.topic, form.filterlist, form.startresultrow])).toEqual([
      ['2027_interlift', 'entity_orga', '0'],
      ['2027_interlift', 'entity_orga', '100'],
    ]);
    expect(result.source.editionLabel).toBe('INTERLIFT 2027');
    expect(result.total).toBe(4);
    expect(result.partial).toBe(false);
    expect(result.exhibitors.map((card) => [card.name, card.booths, card.profileUrl])).toEqual([
      ['2N Telekomunikace a.s.', ['Hall 3 | E201'], `${PAGE_URL}#/detail/2n-telekomunikace-a-s--143865`],
      ['ACLA - WERKE GmbH', ['Hall 4 | C301'], `${PAGE_URL}#/detail/acla-werke-gmbh--143913`],
      ['AH&MET Asansor SAN. VE TIC. LTD. STI.', ['Hall 3A | B400'], `${PAGE_URL}#/detail/ah-met-asansor-san-ve-tic-ltd-sti--143743`],
      ['AKAR ASANSOR Motor Makina San. Ltd. Sti.', ['Hall 1 | D112'], `${PAGE_URL}#/detail/akar-asansor-motor-makina-san-ltd-sti--144062`],
    ]);
    // The placeholder logo is no logo; a real one is kept.
    expect(result.exhibitors[0].logoUrl).toBeNull();
    expect(result.exhibitors[1].logoUrl).toBe('https://static.event-cloud.com/2027_interlift/organizationImages/acla.png');
    expect(JSON.stringify(result.exhibitors)).not.toMatch(/example\.invalid|Placeholder|\+00-0/);
  });

  it("rejects a guide for another year than the catalog edition's", async () => {
    const page = PAGE.replace('2027_interlift', '2025_interlift');
    const [lead] = corussoftAdapter.detect({ url: PAGE_URL, html: page }, { site: 'interlift.de', target: INTERLIFT });
    const { ctx, forms } = context(INTERLIFT, [ANSWER_1]);
    const result = await corussoftAdapter.resolve(lead, ctx);
    expect(result.kind).toBe('rejected');
    expect(forms).toHaveLength(0);
  });

  it('reports a guide with no exhibitors yet as empty, and an unexpected answer as unparseable', () => {
    expect(corussoftPage(`<result><entities count="0" hasMore="false"></entities></result>`, PAGE_URL)).toEqual({ cards: [], total: 0, hasMore: false });
    expect(corussoftPage('<html>maintenance</html>', PAGE_URL)).toBeNull();
    expect(corussoftSlug('Akis Asansör Makina')).toBe('akis-asansor-makina');
  });
});
