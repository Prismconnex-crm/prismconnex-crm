import { describe, expect, it } from 'vitest';
import { aboutContent, eventTypes, hasOfficialAbout, readAboutPage } from '@/lib/find-shows/event-about';
import { parseFindShowDetailHtml } from '@/lib/find-shows/eventseye';
import { AboutFetchError, discoverEventAbout, type AboutInput } from '@/lib/find-shows/event-about-discovery';

const edition = { name: 'EDTECH SHOW', startDate: '2027-01-20', endDate: '2027-01-22' };

const page = (body: string, title = 'EdTech Show London') => `<html lang="en"><head><title>${title}</title></head><body>
  <nav><ul><li>Who should attend</li><li>Register</li></ul></nav><main>${body}</main>
  <footer><h2>Highlights</h2><ul><li>Terms</li><li>Careers page</li></ul></footer></body></html>`;

const BODY = `
  <h1>EdTech Show London</h1>
  <p>EdTech Show is the leading <b>exhibition</b> for schools and universities that want to teach with technology. Register now for tickets.</p>
  <p>The EdTech Show has been an excellent platform for us and it exceeded our expectations in every single way.</p>
  <h2>Key highlights</h2>
  <h3>Robotics Zone</h3><p>Try the latest classroom robots with the people who build them.</p>
  <h3>2025 winners</h3><p>The winners of the awards that were given at the previous show.</p>
  <h3>Want to know more?</h3><p>Ask the team at the desk and they will help you with it.</p>
  <h3>Networking lounge</h3><p>Meet other teachers and the suppliers in a quiet corner of the hall.</p>
  <h2>Who should attend</h2><ul><li>Teachers</li><li>School leaders</li><li>Join us today</li><li>Investors</li></ul>
  <h2>Product categories</h2><ul><li>Software</li><li>Hardware</li><li>Furniture</li></ul>
  <h2>Key themes</h2><ul><li>AI in the classroom</li><li>Inclusion</li></ul>`;

describe('reading an official page', () => {
  const about = readAboutPage(page(BODY), edition);

  it('keeps official text word for word and stops at a call to action', () => {
    expect(about.overview).toEqual(['EdTech Show is the leading exhibition for schools and universities that want to teach with technology.']);
  });

  it('reads each section from its own heading only', () => {
    expect(about.audience.map((item) => item.title)).toEqual(['Teachers', 'School leaders', 'Investors']);
    expect(about.sectors).toEqual(['Software', 'Hardware', 'Furniture']);
    expect(about.topics.map((item) => item.title)).toEqual(['AI in the classroom', 'Inclusion']);
  });

  it('drops other editions and questions, and never reads menus or footers', () => {
    expect(about.highlights.map((item) => item.title)).toEqual(['Robotics Zone']);
    expect(about.networking.map((item) => item.title)).toEqual(['Networking lounge']);
  });

  it('finds nothing on a page without such sections, or in another language', () => {
    expect(hasOfficialAbout(readAboutPage(page('<h1>Home</h1><p>Buy your tickets here.</p>'), edition))).toBe(false);
    const german = '<h2>Highlights</h2><h3>Live-Musik</h3><p>Erlebt das Thema Hochzeit hautnah und genießt unser vielseitiges Rahmenprogramm auf der Messe.</p>';
    expect(hasOfficialAbout(readAboutPage(page(german), edition))).toBe(false);
  });
});

describe('layouts that used to be read as nothing', () => {
  it('reads an English page that is mostly names and lists', () => {
    const names = Array.from({ length: 80 }, (_, index) => `<li>Dental Imaging Systems ${index}</li>`).join('');
    const about = readAboutPage(page(`<h2>Who should attend</h2><h3>Dentists</h3><p>Clinicians who want to see new equipment for their practice and compare it.</p><h2>Brands</h2><ul>${names}</ul>`), edition);
    expect(about.audience.map((item) => item.title)).toEqual(['Dentists']);
  });

  it('reads highlights written as "Title: text" paragraphs', () => {
    const about = readAboutPage(page(`<h2>Why visit the show?</h2>
      <p>Compare Solutions: Evaluate brands side by side and find the right fit for your school.</p>
      <p>Gain Knowledge: Attend sessions and discussions that are led by international experts.</p>`), edition);
    expect(about.highlights.map((item) => item.title)).toEqual(['Compare Solutions', 'Gain Knowledge']);
  });

  it('reads stages printed as headings beside their title, and stops at the next group', () => {
    const entry = (title: string) => `<h2>${title}</h2><p>Sessions for the people who work with this subject every day.</p>`;
    const about = readAboutPage(page(`<h2>Content Stages</h2>${['Higher Education', 'Inclusion', 'Innovation'].map(entry).join('')}<h2>Solution Zones</h2>${entry('Hardware')}`), edition);
    expect(about.topics.map((item) => item.title)).toEqual(['Higher Education', 'Inclusion', 'Innovation']);
  });

  it('does not take slogans or table captions for kinds of visitors', () => {
    const about = readAboutPage(page('<h2>Who you will see</h2><h3>Everyone Here Is the Real Deal</h3><h3>Top Retail Chains</h3><h3>Buyers</h3><p>The people who buy for the schools of the country.</p>'), edition);
    expect(about.audience.map((item) => item.title)).toEqual(['Buyers']);
  });
});

describe('what the tab shows', () => {
  const event = { ...edition, description: 'International conference & exhibition for education', webDescription: '', categories: ['General' as const] };

  it('names only the event types the listing states', () => {
    expect(eventTypes(event)).toEqual(['Exhibition', 'Conference']);
    expect(eventTypes({ name: 'MY DOG', description: 'The largest dog event in the Nordics' })).toEqual([]);
  });

  it('with no official information shows the listing alone and leaves the other sections empty', () => {
    const shown = aboutContent(event, null, null);
    expect(shown.overview).toEqual([event.description]);
    expect([shown.highlights, shown.audience, shown.sectors, shown.topics, shown.networking].every((section) => !section.length)).toBe(true);
  });
});

describe('the listing page', () => {
  it('gives its industries and audience, which stand in where the website says nothing', () => {
    const html = `<div class="industries" title="x"><h2>Related industries</h2><a href="a.html">Education &amp; Training</a><a href="b.html">Multimedia Technologies</a></div>
      <div class="ac-group"><div class="audience" title="Audience for X"><h2>Audience</h2> Trade &amp; General Public </div></div>`;
    const detail = parseFindShowDetailHtml(html, { seedAsset: { bannerUrl: null, logoUrl: null, eventseyeUrl: null }, venue: '', website: '' });
    expect(detail).toMatchObject({ industries: ['Education & Training', 'Multimedia Technologies'], audience: 'Trade & General Public' });

    const event = { ...edition, description: 'A show', webDescription: '', categories: ['General' as const] };
    const shown = aboutContent(event, null, null, detail);
    expect(shown.sectors).toEqual(detail.industries);
    expect(shown.audience).toEqual([{ title: 'Trade & General Public' }]);
  });
});

describe('finding the event on its website', () => {
  const input: AboutInput = { ...edition, city: 'London (UK - United Kingdom)', website: 'https://www.edtech.test/', sharedSite: false };
  const site = (pages: Record<string, string>) => {
    const asked: string[] = [];
    const fetcher = async (url: string) => {
      asked.push(url);
      const html = pages[url];
      return html === undefined ? { ok: false, status: 404, url } : { ok: true, status: 200, url, html };
    };
    return { asked, fetcher };
  };

  it('follows a portfolio home page to the edition with our dates', async () => {
    const card = (name: string, dates: string, host: string) => `<div><h3>${name}</h3><p>${dates}</p><a href="https://${host}/">Visit site</a></div>`;
    const { asked, fetcher } = site({
      'https://www.edtech.test/': page(`${card('UK', '20-22 January 2027', 'uk.edtech.test')}${card('Asia', '29-30 September 2027', 'asia.edtech.test')}`),
      'https://uk.edtech.test/': page(BODY),
    });
    const found = await discoverEventAbout(input, fetcher);
    expect(found.sources).toEqual(['https://uk.edtech.test/']);
    expect(asked.some((url) => url.includes('asia.'))).toBe(false);
    expect(found.about.networking.map((item) => item.title)).toEqual(['Networking lounge']);
  });

  it('reads nothing from a shared site that is not about this event', async () => {
    const { fetcher } = site({ 'https://www.edtech.test/': page(BODY, 'Home and Garden Expo') });
    const found = await discoverEventAbout({ ...input, name: 'BOAT FAIR GENOA', sharedSite: true }, fetcher);
    expect(hasOfficialAbout(found.about)).toBe(false);
  });

  it('honours robots.txt', async () => {
    const { asked, fetcher } = site({ 'https://www.edtech.test/robots.txt': 'User-agent: *\nDisallow: /', 'https://www.edtech.test/': page(BODY) });
    expect(hasOfficialAbout((await discoverEventAbout(input, fetcher)).about)).toBe(false);
    expect(asked).toEqual(['https://www.edtech.test/robots.txt']);
  });

  it('does not follow a shared site to another city', async () => {
    const card = (city: string, dates: string) => `<div><h3>${city}</h3><p>${dates}</p><a href="/city/${city.toLowerCase()}">Details</a></div>`;
    const { fetcher } = site({
      'https://www.edtech.test/': page(`${card('Miami', '20 January 2027')}${card('Paris', '3 March 2027')}`, 'EdTech Show'),
      'https://www.edtech.test/city/miami': page(BODY.replace(/London/g, 'Miami'), 'EdTech Show Miami'),
    });
    const found = await discoverEventAbout({ ...input, sharedSite: true, otherCities: ['Miami', 'Paris'] }, fetcher);
    expect(hasOfficialAbout(found.about)).toBe(false);
  });

  it('reads nothing when the address now leads to a sister show on another website', async () => {
    const fetcher = async (url: string) => ({ ok: true, status: 200, url: 'https://www.edtech-oslo.test/', html: url.endsWith('robots.txt') ? '' : page(BODY.replace(/London/g, 'Oslo'), 'EdTech Show Oslo') });
    const found = await discoverEventAbout(input, fetcher);
    expect(hasOfficialAbout(found.about)).toBe(false);
    expect(found.otherEvent).toBe(true);
  });

  it('hands over a partly read site as partial, so it is not kept as the full answer', async () => {
    const fetcher = async (url: string) => {
      if (url === 'https://www.edtech.test/') return { ok: true, status: 200, url, html: page(`${BODY}<a href="/why-visit">Why visit</a>`) };
      return { ok: false, status: url.endsWith('robots.txt') ? 404 : 503, url };
    };
    const error = await discoverEventAbout(input, fetcher).catch((cause) => cause);
    expect(error).toBeInstanceOf(AboutFetchError);
    expect(error.partial.about.audience.length).toBeGreaterThan(0);
  });

  it('falls back to the description the page publishes about itself', async () => {
    const html = page('<h1>EdTech Show London</h1>').replace('<title>', '<meta name="description" content="Meet the people and the companies that are changing the way schools teach with technology."><title>');
    const { fetcher } = site({ 'https://www.edtech.test/': html });
    expect((await discoverEventAbout(input, fetcher)).about.overview).toEqual(['Meet the people and the companies that are changing the way schools teach with technology.']);
  });

  it('reports a site that is down as a failure, never as "nothing published"', async () => {
    const down = async (url: string) => ({ ok: false, status: 503, url });
    await expect(discoverEventAbout(input, down)).rejects.toBeInstanceOf(AboutFetchError);
  });
});
