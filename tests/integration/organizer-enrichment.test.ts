import { describe, expect, it } from 'vitest';
import {
  distinctiveTokens,
  extractEmails,
  extractIdentities,
  extractLdOrganizations,
  extractLogoCandidates,
  extractOrganiserLinks,
  extractPhones,
  hostOf,
  isCopyrightEvidence,
  isDepartmentPage,
  labelCarriesName,
  isFreeMailDomain,
  isSafeLogo,
  isSharedHost,
  matchIdentity,
  normalizeLinkedInCompany,
  officeFitsSite,
  phoneFitsOffice,
  pickBusinessEmail,
  pickLinkedIn,
  pickPhone,
  registrableDomain,
  statusFor,
} from '@/lib/find-shows/organizer-enrichment';

const bytes = (text: string) => new TextEncoder().encode(text.padEnd(200, ' '));

describe('organizer enrichment rules', () => {
  it('reduces hosts to registrable domains', () => {
    expect(hostOf('http://www.bettshow.com/x')).toBe('bettshow.com');
    expect(registrableDomain('asia.bettshow.com')).toBe('bettshow.com');
    expect(registrableDomain('events.fiera.co.uk')).toBe('fiera.co.uk');
    expect(hostOf('mailto:x@y.com')).toBeNull();
  });

  it('knows free mail and shared hosts', () => {
    expect(isFreeMailDomain('gmail.com')).toBe(true);
    expect(isFreeMailDomain('163.com')).toBe(true);
    expect(isFreeMailDomain('hyve.group')).toBe(false);
    expect(isSharedHost('facebook.com')).toBe(true);
    expect(isSharedHost('www.eventbrite.co.uk')).toBe(true);
    expect(isSharedHost('ptak-expo.com')).toBe(false);
  });

  it('drops legal forms and generic words from names', () => {
    expect(distinctiveTokens('Hyve Group Plc')).toEqual(['hyve']);
    expect(distinctiveTokens('SposiExpo S.r.l.')).toEqual(['sposiexpo']);
    expect(distinctiveTokens('International Exhibitions')).toEqual(['international', 'exhibitions']);
  });

  it('matches a site only when it names itself the organizer', () => {
    expect(matchIdentity('Hyve Group Plc', ['Hyve Group'], 'hyve.group').strength).toBe('strong');
    expect(matchIdentity('AKJ Associates', ['Home'], 'akjassociates.com').strength).toBe('strong');
    expect(matchIdentity('Ptak Warsaw Expo', ['© 2026 Ptak Warsaw Expo sp. z o.o.'], 'warsawexpo.eu').strength).toBe('strong');
    expect(matchIdentity('Tüyap Fairs and Exhibitions Organization Inc.', ['TÜYAP - Fuarcılık'], 'tuyap.com.tr').strength).not.toBe('none');
    // A show's own site that names another company is not the organizer's site.
    expect(matchIdentity('AKJ Associates', ['e-Crime & Cybersecurity Congress'], 'e-crimecongress.com').strength).toBe('none');
    expect(matchIdentity('Informa Markets', ['Arab Health 2027'], 'arabhealthonline.com').strength).toBe('none');
    expect(matchIdentity('RX Global Events', ['RX'], 'rxglobal.com').strength).toBe('strong');
    // informa.com never calls itself "Informa Markets": a parent's site is not the division's.
    expect(matchIdentity('Informa Markets', ['Informa PLC', 'Informa'], 'informa.com').strength).toBe('none');
    expect(matchIdentity('Informa Markets', ['Informa Markets'], 'informamarkets.com').strength).toBe('strong');
    // Generic-only names never match on a generic word alone.
    expect(matchIdentity('International Exhibitions', ['Expo Center'], 'expocenter.ru').strength).toBe('none');
  });

  it('tells an organizer\'s own domain from one of its show sites', () => {
    expect(labelCarriesName('Ptak Warsaw Expo', 'warsawexpo')).toBe(true);
    expect(labelCarriesName('Ifema (Feria de Madrid)', 'ifema')).toBe(true);
    expect(labelCarriesName('MTP Grupa', 'mtp')).toBe(true);
    expect(labelCarriesName('Landesmesse Stuttgart GmbH', 'messe-stuttgart')).toBe(true);
    expect(labelCarriesName('NMMA (National Marine Manufacturers Association)', 'nmma')).toBe(true);
    expect(labelCarriesName('Diversified Exhibitions Australia', 'finefoodaustralia')).toBe(false);
    expect(labelCarriesName('RX Africa', 'africaautomationtechnologyfair')).toBe(false);
    expect(labelCarriesName('Business Show Media', 'greatbritishbusinessshow')).toBe(false);
    expect(labelCarriesName('Northstar Meetings Group', 'themeetingsshow')).toBe(false);
    expect(isCopyrightEvidence('site identifies as "© 2026 Nuernbergmesse India"')).toBe(true);
    expect(isCopyrightEvidence('site identifies as "Smart Grid Observer. All rights reserved"')).toBe(true);
    expect(isCopyrightEvidence('site identifies as "IFEMA MADRID"')).toBe(false);
  });

  it('reads schema.org Organization blocks, including @graph', () => {
    const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"x"},
      {"@type":"Organization","name":"Acme Events","legalName":"Acme Events Ltd","logo":{"@type":"ImageObject","url":"https://acme.com/logo.png"},
      "telephone":"+44 20 1234 5678","sameAs":["https://www.linkedin.com/company/acme-events/"]}]}</script>`;
    const [org] = extractLdOrganizations(html);
    expect(org).toMatchObject({ name: 'Acme Events', legalName: 'Acme Events Ltd', logo: 'https://acme.com/logo.png', telephone: '+44 20 1234 5678' });
    expect(extractIdentities(html)).toContain('Acme Events Ltd');
  });

  it('finds "organised by" links', () => {
    const html = '<footer><p>Organised by <a href="https://www.akjassociates.com">AKJ Associates</a></p><a href="/tickets">Tickets</a></footer>';
    expect(extractOrganiserLinks(html, 'https://e-crimecongress.com/').map((l) => l.url)).toEqual(['https://www.akjassociates.com/']);
  });

  it('picks LinkedIn company pages the site links to', () => {
    expect(normalizeLinkedInCompany('https://uk.linkedin.com/company/Hyve-Group-Limited/about')).toBe('https://www.linkedin.com/company/hyve-group-limited/');
    expect(normalizeLinkedInCompany('https://www.linkedin.com/in/someone')).toBeNull();
    expect(pickLinkedIn(['https://www.linkedin.com/company/acme/', 'https://linkedin.com/company/acme'], 'Acme')).toBe('https://www.linkedin.com/company/acme/');
    expect(pickLinkedIn(['https://www.linkedin.com/company/acme/', 'https://www.linkedin.com/company/partner/'], 'Acme Ltd')).toBe('https://www.linkedin.com/company/acme/');
    expect(pickLinkedIn(['https://www.linkedin.com/company/one/', 'https://www.linkedin.com/company/two/'], 'Acme Ltd')).toBeNull();
    expect(pickLinkedIn(['https://www.linkedin.com/showcase/sima---salon-inmobiliario/'], 'Grupo Planner')).toBeNull();
    expect(pickLinkedIn(['https://www.linkedin.com/company/rx-global/'], 'RX Japan')).toBe('https://www.linkedin.com/company/rx-global/');
  });

  it('drops an office in another country than the site\'s country domain', () => {
    const table = { ZA: { name: 'South Africa' }, GB: { name: 'United Kingdom' }, FR: { name: 'France' } };
    expect(officeFitsSite('France', 'rxglobal.co.za', table)).toBe(false);
    expect(officeFitsSite('South Africa', 'rxglobal.co.za', table)).toBe(true);
    expect(officeFitsSite('UK', 'halldale.co.uk', table)).toBe(true);
    expect(officeFitsSite('France', 'informa.com', table)).toBe(true);
    expect(officeFitsSite('Belgium', 'brand.io', table)).toBe(true);
  });

  it('drops a phone from another country than the office', () => {
    expect(phoneFitsOffice('86 10 8455 6677', 'United Kingdom')).toBe(false);
    expect(phoneFitsOffice('+44 20 3545 9400', 'United Kingdom')).toBe(true);
    expect(phoneFitsOffice('020 3545 9400', 'United Kingdom')).toBe(true);
    expect(phoneFitsOffice('+32 2 740 10 70', null)).toBe(true);
  });

  it('keeps only role mailboxes on the organizer domain', () => {
    const emails = extractEmails('<a href="mailto:jane.doe@acme.com">Jane</a> info@acme.com sales@other.com <a href="mailto:events@acme.com?subject=x">x</a>');
    expect(pickBusinessEmail(emails, ['acme.com'])).toBe('info@acme.com');
    expect(pickBusinessEmail(['jane.doe@acme.com'], ['acme.com'])).toBeNull();
    expect(pickBusinessEmail(['info@gmail.com'], ['acme.com'])).toBeNull();
  });

  it('reads phones from tel: links and labels, and refuses ambiguity', () => {
    const phones = extractPhones('<a href="tel:+442035459400">call</a><p>Tel: +44 (0)20 3545 9400</p><p>Order no. 12345</p>');
    expect(phones).toContain('+442035459400');
    expect(pickPhone([{ kind: 'contact', phones }], null)).toMatch(/^\+44/);
    expect(pickPhone([{ kind: 'other', phones: ['+1 555 0100 111', '+1 555 0100 222'] }], null)).toBeNull();
  });

  it('finds header logos and rejects unsafe SVG', () => {
    const html = '<header><a class="site-logo" href="/"><img src="/img/acme-logo.svg" alt="Acme"></a><img src="/hero.jpg"></header>';
    expect(extractLogoCandidates(html, 'https://acme.com/')).toEqual(['https://acme.com/img/acme-logo.svg']);
    expect(isSafeLogo('image/svg+xml', bytes('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>')).ok).toBe(true);
    expect(isSafeLogo('image/svg+xml', bytes('<svg><script>alert(1)</script></svg>')).ok).toBe(false);
    expect(isSafeLogo('image/svg+xml', bytes('<svg onload="x()"></svg>')).ok).toBe(false);
    expect(isSafeLogo('image/svg+xml', bytes('<svg><path fill="#FFFFFF" d="M0 0"/><path style="fill:#fff"/></svg>')).ok).toBe(false);
    expect(extractLogoCandidates('<header><img class="logo" src="/logo-studyrama-blanc.svg"><img class="logo" src="/favicon.png"></header>', 'https://x.com/')).toEqual([]);
    expect(isDepartmentPage('https://www.informa.com/investors/investor-relations-contacts/')).toBe(true);
    expect(isDepartmentPage('https://www.easyfairs.com/contact/our-offices/')).toBe(false);
    expect(isSafeLogo('text/html', bytes('<html>not found</html>')).ok).toBe(false);
  });

  it('grades completeness', () => {
    expect(statusFor(null, false)).toBe('UNAVAILABLE');
    expect(statusFor(null, true)).toBe('FAILED');
    expect(statusFor({ website: 'x', phone: 'y' }, false)).toBe('PARTIAL');
    expect(statusFor({ website: 'x', phone: 'y', logo: 'l', office: {}, email: 'e', linkedin: 'li' }, false)).toBe('COMPLETE');
  });
});
