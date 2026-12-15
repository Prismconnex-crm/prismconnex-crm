import { describe, expect, it } from 'vitest';
import {
  employeeBucket,
  employeeRangeFromText,
  extractFirmographics,
  foundedFromText,
  matchWikidataCandidate,
  mergeFirmographics,
  readJsonLd,
  visibleText,
  wikidataEmployeeRange,
  wikidataYear,
} from '@/lib/exhibitors/firmographics';

/**
 * The rules behind the Founded and Employee range cards on an exhibitor
 * profile. Cases are drawn from the shapes the BETT exhibitors' own sites
 * actually publish, plus the false positives the first pass produced — kept so
 * the thresholds cannot quietly drift back.
 */
describe('employeeBucket', () => {
  it('uses the same ladder DiscoveryCompany.employeeRange already uses', () => {
    expect(employeeBucket(1)).toBe('1-10');
    expect(employeeBucket(10)).toBe('1-10');
    expect(employeeBucket(11)).toBe('11-20');
    expect(employeeBucket(40)).toBe('21-50');
    expect(employeeBucket(500)).toBe('201-500');
    expect(employeeBucket(501)).toBe('501-1000');
    expect(employeeBucket(228_000)).toBe('10001+');
  });

  it('refuses a count that is not a count', () => {
    expect(employeeBucket(0)).toBeNull();
    expect(employeeBucket(-5)).toBeNull();
    expect(employeeBucket(Number.NaN)).toBeNull();
  });
});

describe('visibleText', () => {
  it('drops script bodies, where four-digit numbers are not claims', () => {
    const text = visibleText(
      '<body><script>var build = 2019; var since = "founded in 1899";</script><p>Hello</p></body>'
    );
    expect(text).toBe('Hello');
  });

  it('decodes entities so a sentence reads as written', () => {
    expect(visibleText('<p>Smith &amp; Co. &ndash; founded 1994</p>')).toBe(
      'Smith & Co. - founded 1994'
    );
  });
});

describe('foundedFromText', () => {
  it('reads a plain statement', () => {
    const hit = foundedFromText('Avantis Education was founded in 2003 and builds ClassVR.');
    expect(hit?.founded).toBe('2003');
    expect(hit?.evidence).toContain('founded in 2003');
  });

  it('accepts the marketing voice when nothing stronger is on the page', () => {
    expect(foundedFromText('Serving schools since 1987.')?.founded).toBe('1987');
    expect(foundedFromText('Trusted by UK schools since 2014.')?.founded).toBe('2014');
  });

  it('prefers the outright statement over the marketing one', () => {
    const hit = foundedFromText('Since 1990 we have supplied schools. The company was founded in 1992.');
    expect(hit?.founded).toBe('1992');
  });

  it('stays silent when two equally strong sentences disagree', () => {
    // A partner page citing someone else's founding alongside its own.
    expect(
      foundedFromText('Acme was founded in 1998. Our parent group was established in 1965.')
    ).toBeNull();
  });

  it('ignores a year that cannot be a founding year', () => {
    expect(foundedFromText('Founded in 2099 by nobody.')).toBeNull();
    expect(foundedFromText('Suite 1200, 1500 Market Street.')).toBeNull();
  });

  it('does not read a copyright line as a founding year', () => {
    // "© 2026 Acme Ltd" is on nearly every page and says nothing about founding.
    expect(foundedFromText('© 2026 Acme Ltd. All rights reserved.')).toBeNull();
  });
});

describe('employeeRangeFromText', () => {
  it('reads a stated headcount into a bucket', () => {
    expect(employeeRangeFromText('We are a team of 12 based in Leeds.')?.employeeRange).toBe('11-20');
    expect(employeeRangeFromText('Over 500 employees worldwide.')?.employeeRange).toBe('201-500');
    expect(employeeRangeFromText('Our 1,200 colleagues serve 40 countries.')?.employeeRange).toBe(
      '1001-2000'
    );
  });

  it('reads a published range from its lower bound', () => {
    // Claiming the top of the range would overstate the company.
    expect(employeeRangeFromText('Company size: 501-1000 employees')?.employeeRange).toBe('501-1000');
  });

  it('does not read a room-size chart as a company size', () => {
    // avocor.com: "Room sizes 1-2 People 2-4 People 4-8 People 8-12 People".
    // The first version filed Avocor as a company of ten or fewer.
    expect(
      employeeRangeFromText('Room sizes 1-2 People 2-4 People 4-8 People 8-12 People 12-20 People')
    ).toBeNull();
  });

  it('keeps the phrase that decided it', () => {
    const hit = employeeRangeFromText('A workforce of 85 engineers and designers.');
    expect(hit?.employeeRange).toBe('51-100');
    expect(hit?.evidence).toContain('workforce of 85');
  });

  it('refuses a number that is plainly not a headcount', () => {
    expect(employeeRangeFromText('Trusted by 9,000,000 people every day.')).toBeNull();
    expect(employeeRangeFromText('Teaching 0 people is not a product.')).toBeNull();
  });

  it('does not read a product metric as a headcount', () => {
    // airia.com's homepage dashboard: "2 people are using 2 AI apps you haven't
    // onboarded". The first version filed Airia as a two-person company.
    expect(
      employeeRangeFromText("Critical finding 2 people are using 2 AI apps you haven't onboarded")
    ).toBeNull();
    expect(employeeRangeFromText('Join 40,000 people already learning with us.')).toBeNull();
  });

  it('still counts people when team or staff stands beside the number', () => {
    // advanceditservices.co.uk: "Expert Team 75 people, from service desk analysts…"
    const hit = employeeRangeFromText('Expert Team 75 people, from service desk analysts to network engineers');
    expect(hit?.employeeRange).toBe('51-100');
  });
});

describe('readJsonLd', () => {
  const page = (body: string) =>
    `<html><head><script type="application/ld+json">${body}</script></head><body>nothing here</body></html>`;

  it('takes schema.org Organization markup at its word', () => {
    const hit = readJsonLd(
      page(
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: 'Acme',
          foundingDate: '1998-04-01',
          numberOfEmployees: 240,
        })
      )
    );
    expect(hit.founded).toBe('1998');
    expect(hit.employeeRange).toBe('201-500');
    expect(hit.foundedEvidence).toContain('1998-04-01');
  });

  it('unwraps a QuantitativeValue', () => {
    const hit = readJsonLd(
      page(
        JSON.stringify({
          '@type': 'Corporation',
          numberOfEmployees: { '@type': 'QuantitativeValue', minValue: 51, maxValue: 200 },
        })
      )
    );
    expect(hit.employeeRange).toBe('51-100');
  });

  it('walks a @graph rather than only the top level', () => {
    const hit = readJsonLd(
      page(JSON.stringify({ '@graph': [{ '@type': 'WebSite' }, { '@type': 'Organization', foundingDate: '2011' }] }))
    );
    expect(hit.founded).toBe('2011');
  });

  it('skips a malformed block instead of repairing it', () => {
    expect(readJsonLd(page('{ not json')).founded).toBeNull();
  });

  it('ignores a type that is not an organisation', () => {
    expect(readJsonLd(page(JSON.stringify({ '@type': 'Product', foundingDate: '1990' }))).founded).toBeNull();
  });
});

describe('extractFirmographics', () => {
  it('prefers structured markup over prose, field by field', () => {
    const html = `<html><head>
        <script type="application/ld+json">${JSON.stringify({
          '@type': 'Organization',
          foundingDate: '1996',
        })}</script>
      </head><body><p>Founded in 1999. A team of 30 people.</p></body></html>`;
    const result = extractFirmographics(html);
    expect(result.founded).toBe('1996');
    // Nothing structured said anything about headcount, so the sentence stands.
    expect(result.employeeRange).toBe('21-50');
    expect(result.kind).toBe('jsonld');
  });

  it('returns an empty result rather than a guess', () => {
    const result = extractFirmographics('<html><body><p>We sell whiteboards.</p></body></html>');
    expect(result.founded).toBeNull();
    expect(result.employeeRange).toBeNull();
    expect(result.kind).toBeNull();
  });

  it('handles an empty document', () => {
    expect(extractFirmographics('').founded).toBeNull();
  });
});

describe('mergeFirmographics', () => {
  it('lets the first page to answer a field win', () => {
    const merged = mergeFirmographics([
      { founded: null, foundedEvidence: null, employeeRange: '21-50', employeeEvidence: 'team of 30', kind: 'text' },
      { founded: '1998', foundedEvidence: 'founded in 1998', employeeRange: '501-1000', employeeEvidence: 'x', kind: 'text' },
    ]);
    expect(merged.founded).toBe('1998');
    expect(merged.employeeRange).toBe('21-50');
  });

  it('records structured markup as the strongest evidence used', () => {
    const merged = mergeFirmographics([
      { founded: null, foundedEvidence: null, employeeRange: null, employeeEvidence: null, kind: null },
      { founded: '2001', foundedEvidence: 'foundingDate: 2001', employeeRange: null, employeeEvidence: null, kind: 'jsonld' },
    ]);
    expect(merged.kind).toBe('jsonld');
  });

  it('reports nothing when no page answered', () => {
    const merged = mergeFirmographics([
      { founded: null, foundedEvidence: null, employeeRange: null, employeeEvidence: null, kind: null },
    ]);
    expect(merged).toEqual({
      founded: null,
      foundedEvidence: null,
      employeeRange: null,
      employeeEvidence: null,
      kind: null,
    });
  });
});

describe('matchWikidataCandidate', () => {
  const company = (over = {}) => ({
    id: 'Q1',
    label: 'Acme',
    aliases: [],
    sites: ['acme.com'],
    claimProps: ['P856', 'P571', 'P1128'],
    ...over,
  });

  it('accepts the entity whose official website is the exhibitor', () => {
    expect(matchWikidataCandidate(company(), { name: 'Totally Different Ltd', host: 'acme.com' })).toBe(
      'domain'
    );
  });

  it('accepts a name match the websites corroborate', () => {
    // Acer exhibits as acer.com; Wikidata lists acer-group.com.
    const acer = company({ label: 'Acer Inc.', sites: ['acer-group.com'] });
    expect(matchWikidataCandidate(acer, { name: 'Acer', host: 'acer.com' })).toBe('name');
  });

  it('refuses a name match with nothing to check it against', () => {
    // An unrelated "Airia" founded in 1968 was attached to an AI company this way.
    const airia = company({ label: 'Airia', sites: [], claimProps: ['P571', 'P159'] });
    expect(matchWikidataCandidate(airia, { name: 'Airia', host: 'airia.com' })).toBeNull();
  });

  it('refuses two unrelated companies that share a trading name', () => {
    const other = company({ label: 'Vector', sites: ['vector-mobility.de'] });
    expect(matchWikidataCandidate(other, { name: 'Vector', host: 'vectorsolutions.com' })).toBeNull();
  });

  it('refuses anything that does not read as a business', () => {
    const maple = {
      id: 'Q42292',
      label: 'Acer',
      aliases: [],
      sites: [],
      claimProps: ['P225', 'P105'], // taxon name, taxon rank
    };
    expect(matchWikidataCandidate(maple, { name: 'Acer', host: 'acer.com' })).toBeNull();
  });
});

describe('wikidataYear', () => {
  it('reads a year-precision claim', () => {
    expect(wikidataYear('+1975-04-04T00:00:00Z', 11)).toBe('1975');
    expect(wikidataYear('+1975-00-00T00:00:00Z', 9)).toBe('1975');
  });

  it('refuses a claim the source only made to the decade', () => {
    expect(wikidataYear('+1970-00-00T00:00:00Z', 8)).toBeNull();
  });

  it('refuses a year that cannot be a founding year', () => {
    expect(wikidataYear('+2525-01-01T00:00:00Z', 11)).toBeNull();
  });
});

describe('wikidataEmployeeRange', () => {
  it('buckets a published headcount', () => {
    expect(wikidataEmployeeRange('+221000')).toBe('10001+');
    expect(wikidataEmployeeRange('+75')).toBe('51-100');
  });

  it('has nothing to say about a missing claim', () => {
    expect(wikidataEmployeeRange(null)).toBeNull();
    expect(wikidataEmployeeRange('+0')).toBeNull();
  });
});
