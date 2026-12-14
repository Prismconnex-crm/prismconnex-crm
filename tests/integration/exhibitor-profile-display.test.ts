import { describe, expect, it } from 'vitest';
import {
  brandFromDomain,
  formatHeadcount,
  httpsUrl,
  prettyDomain,
  readEvidence,
  sourceLabel,
} from '@/lib/exhibitors/profile-display';

/**
 * The display rules behind the exhibitor profile's "Official website" link and
 * the provenance tooltips on Founded / Employee range.
 */
describe('brandFromDomain', () => {
  it('drops the extension, which tells a reader nothing the link does not', () => {
    expect(brandFromDomain('bettshow.com')).toBe('bettshow');
    expect(brandFromDomain('https://www.bettshow.com/')).toBe('bettshow');
  });

  it('drops both labels of a two-part public suffix', () => {
    // "lucidpartnership.co" would be a worse answer than the full host.
    expect(brandFromDomain('lucidpartnership.co.uk')).toBe('lucidpartnership');
    expect(brandFromDomain('hktdc.com.hk')).toBe('hktdc');
  });

  it('keeps a multi-label brand intact', () => {
    expect(brandFromDomain('messe-muenchen.de')).toBe('messe-muenchen');
    expect(brandFromDomain('eventseye.com')).toBe('eventseye');
  });

  it('leaves a host with no extension alone rather than trimming it to nothing', () => {
    expect(brandFromDomain('intranet')).toBe('intranet');
  });

  it('has nothing to show for nothing', () => {
    expect(brandFromDomain(null)).toBeNull();
    expect(brandFromDomain('')).toBeNull();
  });
});

describe('httpsUrl', () => {
  it('makes a bare host linkable', () => {
    expect(httpsUrl('bettshow.com')).toBe('https://bettshow.com');
  });

  it('leaves an absolute URL as the author wrote it', () => {
    expect(httpsUrl('https://www.bettshow.com/exhibitors')).toBe('https://www.bettshow.com/exhibitors');
  });

  it('returns null rather than a link to nowhere', () => {
    expect(httpsUrl(null)).toBeNull();
  });
});

describe('prettyDomain', () => {
  it('reduces a URL to its host', () => {
    expect(prettyDomain('https://www.acme.com/about/')).toBe('acme.com/about');
    expect(prettyDomain('http://acme.com')).toBe('acme.com');
  });
});

describe('sourceLabel', () => {
  it('names Wikidata by its entity id, so a claim can be looked up', () => {
    expect(sourceLabel('wikidata:Q2283')).toBe('Wikidata (Q2283)');
    expect(sourceLabel('text:https://acme.com/about + wikidata:Q2283')).toBe('Wikidata (Q2283)');
  });

  it('shows a page as its domain, dropping the evidence-strength prefix', () => {
    expect(sourceLabel('jsonld:https://www.acme.com/about')).toBe('acme.com/about');
    expect(sourceLabel('text:https://acme.com')).toBe('acme.com');
  });

  it('falls back to plain words rather than an empty tooltip', () => {
    expect(sourceLabel(null)).toBe("the company's own website");
  });
});

describe('readEvidence', () => {
  const evidence = [
    'founded: …First established in 2002, we launched… | source: https://4matrix.com/about',
    'employees: employee count on Wikidata (matched by domain) | source: wikidata:Q2283',
  ];

  it('reads a field and the source that answered it', () => {
    expect(readEvidence(evidence, 'founded')).toEqual({
      said: '…First established in 2002, we launched…',
      origin: 'https://4matrix.com/about',
    });
    expect(readEvidence(evidence, 'employees').origin).toBe('wikidata:Q2283');
  });

  it('is keyed by field, because a row can carry one and not the other', () => {
    expect(readEvidence(['employees: a team of 30 | source: https://acme.com'], 'founded')).toEqual({
      said: null,
      origin: null,
    });
  });

  it('survives a line written before origins were stored', () => {
    expect(readEvidence(['founded: founded in 1998'], 'founded')).toEqual({
      said: 'founded in 1998',
      origin: null,
    });
  });
});

describe('exact headcount', () => {
  it('formats a count for the Employee Range card', () => {
    expect(formatHeadcount(39)).toBe('39 employees');
    expect(formatHeadcount(1)).toBe('1 employee');
    expect(formatHeadcount(16940)).toBe('16,940 employees');
  });

  it('names Companies House as the source of a register figure', () => {
    expect(sourceLabel('companies-house:03263172')).toBe('Companies House (company 03263172)');
  });
});
