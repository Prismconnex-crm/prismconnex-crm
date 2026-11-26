import { describe, expect, it } from 'vitest';
import {
  directoryHostRule,
  domainLabel,
  extractHomepageTitle,
  extractProfileWebsite,
  judgeWebsite,
  matchWebsiteToCompany,
  nameTokens,
  profileFetchUrl,
} from '@/lib/exhibitors/website-enrichment';

// Trimmed from live profile pages (fetched 2026-11-08).
const BETT_PROFILE = `
  <div class="m-exhibitor-entry__item__header__logo"><a href="http://classdojo.com" target="_blank"><img src="x"></a></div>
  <div class="m-exhibitor-entry__item__body__contacts__additional__button__website"> <a href="http://classdojo.com" target="_blank" class="p-button p-button--primary">Visit website</a> </div>
  <a class="footer__showoff__link" href="https://www.asp.events/client" target="_blank">Exhibition Website by ASP</a>`;

const GAST_PROFILE = `
  <div class="exhibitor-detail__social-media-item"><a href="https://www.instagram.com/11ergenusswelt/" target="_blank"><span>Instagram</span></a></div>
  </section> <section class="exhibitor-detail__contact highlight-box"> <h2 class="text-uppercase">Website</h2> <p> <a href="http://www.11er.at" target="_blank">http://www.11er.at</a> <br> </p> <h2 class="text-uppercase">E-mail</h2> </section>
  <a href="https://tickets.mzs.at/webshop/327/tickets">Tickets</a>`;

const GAST_NO_SITE = `<section class="exhibitor-detail__contact highlight-box"> <h2 class="text-uppercase">E-mail</h2> <p>x</p></section>
  <a href="https://www.instagram.com/foo/">Instagram</a>`;

describe('extracting the website from an official directory profile', () => {
  it('BETT (ASP Events): the "Visit website" button', () => {
    expect(extractProfileWebsite(BETT_PROFILE, 'https://uk.bettshow.com/solution-providers')).toEqual({ url: 'http://classdojo.com/', extractor: 'asp-events' });
  });

  it('ALLES FÜR DEN GAST (Messezentrum Salzburg): the Website heading, not Instagram or the ticket shop', () => {
    expect(extractProfileWebsite(GAST_PROFILE, 'https://www.gastmesse.at/en/ausstellerverzeichnis/')).toEqual({
      url: 'http://www.11er.at/',
      extractor: 'mzs-exhibitor-detail',
    });
  });

  it('a profile without a website yields nothing — social links are never taken as the website', () => {
    expect(extractProfileWebsite(GAST_NO_SITE)).toBeNull();
  });

  it('a future directory with a plain labelled link works through the generic extractor', () => {
    expect(extractProfileWebsite('<dt>Website</dt><dd><a href="https://www.acme-tools.de/?utm_source=x">acme-tools.de</a></dd>')).toEqual({
      url: 'https://www.acme-tools.de/',
      extractor: 'labelled-website-link',
    });
  });

  it("never returns the directory's own host or the platform's", () => {
    expect(extractProfileWebsite('<a href="https://www.gastmesse.at/en/">Website</a>', 'https://www.gastmesse.at/x')).toBeNull();
    expect(extractProfileWebsite('<a href="https://aapex2026.mapyourshow.com/8_0/">Website</a>')).toBeNull();
  });
});

describe('directory host rules', () => {
  it('BETT profile addresses are rewritten to the live path', () => {
    expect(profileFetchUrl('https://uk.bettshow.com/solution-providers/exhibitors/classdojo')).toBe('https://uk.bettshow.com/exhibitors/classdojo');
  });

  it('Map Your Show is marked blocked, so it is never fetched', () => {
    expect(directoryHostRule('https://aapex2026.mapyourshow.com/8_0/exhibitor/exhibitor-details.cfm?exhid=1')?.blockedReason).toMatch(/bot challenge/);
  });

  it('an unknown directory gets no rule (default politeness), and unsafe addresses are refused', () => {
    expect(directoryHostRule('https://www.gastmesse.at/en/')).toBeNull();
    expect(profileFetchUrl('javascript:alert(1)')).toBeNull();
  });
});

describe('matching a website to the company', () => {
  it('legal forms and filler words are ignored', () => {
    expect(nameTokens('11er Nahrungsmittel GmbH & Co KG')).toEqual(['11er', 'nahrungsmittel']);
  });

  it('domain labels', () => {
    expect(domainLabel('http://www.11er.at/')).toBe('11er');
    expect(domainLabel('https://shop.acme-tools.co.uk/')).toBe('acmetools');
  });

  it('accepts the domain carrying the name, an umlaut either way, or the initials', () => {
    expect(matchWebsiteToCompany('11er Nahrungsmittel GmbH', 'http://www.11er.at/').matched).toBe(true);
    expect(matchWebsiteToCompany('ClassDojo', 'http://classdojo.com/').matched).toBe(true);
    expect(matchWebsiteToCompany('Müller Kaffee GmbH', 'https://www.mueller-kaffee.at/').matched).toBe(true);
    expect(matchWebsiteToCompany('Müller Kaffee GmbH', 'https://www.muller-kaffee.at/').matched).toBe(true);
    expect(matchWebsiteToCompany('Advance Auto Parts', 'https://aap.com/').matched).toBe(true);
  });

  it('accepts a homepage title naming the company when the domain does not', () => {
    expect(matchWebsiteToCompany('Brau Union Österreich', 'https://www.heineken.at/', 'Brau Union Österreich | Startseite').matched).toBe(true);
  });

  it("rejects another company's site", () => {
    expect(matchWebsiteToCompany('Acme Tools GmbH', 'https://www.bosch.de/', 'Bosch Global').matched).toBe(false);
  });

  it('reads og:site_name and <title>', () => {
    expect(extractHomepageTitle('<meta property="og:site_name" content="ClassDojo"><title>Home &amp; more</title>')).toBe('ClassDojo | Home & more');
  });
});

describe('verdicts', () => {
  const site = { reachable: true, status: 200, finalUrl: 'http://www.11er.at/', title: '11er' };

  it('verified only with profile + live site + name match', () => {
    expect(judgeWebsite({ companyName: '11er Nahrungsmittel', candidate: 'http://www.11er.at/', profileRead: true, site }).verdict).toBe('verified');
  });

  it('review when the site does not answer, does not match, or is shared with another exhibitor', () => {
    expect(judgeWebsite({ companyName: '11er', candidate: 'http://www.11er.at/', profileRead: true, site: { ...site, reachable: false, status: 503 } }).verdict).toBe('review');
    expect(judgeWebsite({ companyName: 'Acme', candidate: 'https://www.bosch.de/', profileRead: true, site: { ...site, finalUrl: null, title: 'Bosch' } }).verdict).toBe('review');
    expect(judgeWebsite({ companyName: '11er', candidate: 'http://www.11er.at/', profileRead: true, site, sharedWith: ['Other GmbH'] }).verdict).toBe('review');
  });

  it('none-published and profile-unavailable are reported, never filled in', () => {
    expect(judgeWebsite({ companyName: 'X', candidate: null, profileRead: true, site: null }).verdict).toBe('none-published');
    expect(judgeWebsite({ companyName: 'X', candidate: null, profileRead: false, site: null }).verdict).toBe('profile-unavailable');
  });
});
