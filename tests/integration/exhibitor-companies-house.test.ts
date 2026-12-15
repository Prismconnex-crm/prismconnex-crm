import { describe, expect, it } from 'vitest';
import {
  exactCountFromEvidence,
  extractCompanyNumbers,
  hasLegalSuffix,
  normalizeCompanyName,
  parseAccountsDocuments,
  parseAverageEmployees,
  parseCompanyProfile,
  parseSearchResults,
  registerNameFits,
  sameCompanyName,
} from '@/lib/exhibitors/companies-house';

describe('extractCompanyNumbers', () => {
  it('reads the common footer phrasings and pads to eight digits', () => {
    expect(extractCompanyNumbers('Registered in England and Wales. Company No. 09655303.')).toEqual(['09655303']);
    expect(extractCompanyNumbers('Registered in England No: 3263172')).toEqual(['03263172']);
    expect(extractCompanyNumbers('Company registration number SC123456')).toEqual(['SC123456']);
  });

  it('ignores VAT numbers and phone numbers', () => {
    expect(extractCompanyNumbers('VAT Reg No 123 4567 89')).toEqual([]);
    expect(extractCompanyNumbers('Call 01604 671691 today')).toEqual([]);
  });
});

describe('names', () => {
  it('treats Ltd and Limited as the same register entry', () => {
    expect(sameCompanyName('Crick Software Ltd', 'CRICK SOFTWARE LIMITED')).toBe(true);
    expect(sameCompanyName('D-Tech International Ltd', 'D-TECH INTERNATIONAL LIMITED')).toBe(true);
  });

  it('keeps distinct words distinct', () => {
    expect(sameCompanyName('Exa', 'EXA NETWORKS LIMITED')).toBe(false);
    expect(sameCompanyName('Acme', 'ACME UK LIMITED')).toBe(false);
  });

  it('knows a legal name when it sees one', () => {
    expect(hasLegalSuffix('Cloud Design Box Ltd')).toBe(true);
    expect(hasLegalSuffix('Pearson plc')).toBe(true);
    expect(hasLegalSuffix('Canva Education')).toBe(false);
    expect(normalizeCompanyName('Bits & Bobs Ltd.')).toBe('bits and bobs');
  });

  it('only trusts a site-printed number whose register name fits the company', () => {
    expect(registerNameFits('CPOMS SYSTEMS LIMITED', 'CPOMS', 'cpoms.co.uk')).toBe(true);
    expect(registerNameFits('JUSTASKED LIMITED', 'Ask Ed', 'justasked.ai')).toBe(true);
    expect(registerNameFits('PIXEL WEB DESIGN LIMITED', 'Crick Software Ltd', 'cricksoft.com')).toBe(false);
  });
});

describe('Companies House pages', () => {
  it('parses search results with status', () => {
    const html = `
      <li class="type-company"><h3><a href="{{url}}">{{{title}}}</a></h3></li>
      <li class="type-company"><h3><a class="govuk-link" href="/company/03263172"
        onclick="javascript:_paq.push(['x'])"title="View company">
        CRICK SOFTWARE LIMITED</a></h3>
        <p class="meta crumbtrail"> 03263172 - Incorporated on 14 October 1996 </p></li>
      <li class="type-company"><h3><a class="govuk-link" href="/company/04284938">CRICKETT SOFTWARE LIMITED</a></h3>
        <p class="meta crumbtrail"> 04284938 - Dissolved on 17 January 2017 </p></li>`;
    expect(parseSearchResults(html)).toEqual([
      { number: '03263172', name: 'CRICK SOFTWARE LIMITED', active: true },
      { number: '04284938', name: 'CRICKETT SOFTWARE LIMITED', active: false },
    ]);
  });

  it('parses a company overview', () => {
    const html = `<h1 class="heading-xlarge">CRICK SOFTWARE LIMITED</h1>
      <dl><dt>Company status</dt><dd>Active</dd><dt>Company type</dt><dd>Private limited Company</dd>
      <dt>Incorporated on</dt><dd>14 October 1996</dd></dl>`;
    expect(parseCompanyProfile(html)).toEqual({
      name: 'CRICK SOFTWARE LIMITED',
      status: 'Active',
      incorporatedOn: '1996-10-14',
      incorporatedYear: '1996',
    });
  });

  it('lists only inline-XBRL accounts documents', () => {
    const html = `<tr><td>Accounts for a small company made up to 31 March 2025</td>
        <td><a href="/company/1/filing-history/A/document?format=pdf&amp;download=0">PDF</a>
        <a href="/company/1/filing-history/A/document?format=xhtml&amp;download=1">iXBRL</a></td></tr>
      <tr><td>Full accounts made up to 31 March 2024</td><td><a href="/company/1/filing-history/B/document?format=pdf">PDF</a></td></tr>`;
    const docs = parseAccountsDocuments(html);
    expect(docs).toHaveLength(1);
    expect(docs[0].href).toBe('/company/1/filing-history/A/document?format=xhtml&download=1');
  });
});

describe('parseAverageEmployees', () => {
  it('takes the figure for the latest period, not the comparative year', () => {
    const xhtml = `
      <xbrli:context id="cy"><xbrli:period><xbrli:startDate>2024-04-01</xbrli:startDate><xbrli:endDate>2025-03-31</xbrli:endDate></xbrli:period></xbrli:context>
      <xbrli:context id="py"><xbrli:period><xbrli:startDate>2023-04-01</xbrli:startDate><xbrli:endDate>2024-03-31</xbrli:endDate></xbrli:period></xbrli:context>
      <ix:nonFraction name="uk-core:AverageNumberEmployeesDuringPeriod" contextRef="py" unitRef="pure" decimals="0">35</ix:nonFraction>
      <ix:nonFraction name="uk-core:AverageNumberEmployeesDuringPeriod" contextRef="cy" unitRef="pure" decimals="0">39</ix:nonFraction>`;
    expect(parseAverageEmployees(xhtml)).toEqual({ count: 39, periodEnd: '2025-03-31' });
  });

  it('ignores a negative scale, which no headcount can have', () => {
    const xhtml = '<xbrli:context id="C"><xbrli:period><xbrli:endDate>2025-07-31</xbrli:endDate></xbrli:period></xbrli:context>' +
      '<ix:nonFraction contextRef="C" decimals="2" name="core:AverageNumberEmployeesDuringPeriod" scale="-2" unitRef="Pure">39</ix:nonFraction>';
    expect(parseAverageEmployees(xhtml)).toEqual({ count: 39, periodEnd: '2025-07-31' });
  });

  it('returns null when the accounts do not state it', () => {
    expect(parseAverageEmployees('<ix:nonFraction name="uk-core:Turnover">1</ix:nonFraction>')).toBeNull();
  });
});

describe('exactCountFromEvidence', () => {
  it('accepts exact statements', () => {
    expect(exactCountFromEvidence('numberOfEmployees: 20')).toBe(20);
    expect(exactCountFromEvidence("…k hiding behind ticket numbers. We're a team of 14 who get to know…")).toBe(14);
    expect(exactCountFromEvidence('Expert Team 75 people, from service desk analysts')).toBe(75);
  });

  it('rejects bounds', () => {
    expect(exactCountFromEvidence('We are a team of over 50 specialists')).toBeNull();
    expect(exactCountFromEvidence('more than 200 employees')).toBeNull();
    expect(exactCountFromEvidence('500+ people')).toBeNull();
  });
});
