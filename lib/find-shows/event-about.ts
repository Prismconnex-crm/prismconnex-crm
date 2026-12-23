/**
 * The About tab's content, as pure rules (no network): what the catalog listing says about an event, and
 * what can be read from the pages of its official website.
 *
 * Nothing is written here that a source does not say. Official text is kept word for word and only when it
 * stands under a heading that says what it is ("Who should attend", "Key themes", …); a section nothing
 * answers stays empty and the page leaves it out.
 */
import { findDateMentions } from './event-timing-parse';
import { decodeHtml } from './html-tree';
import type { FindShowEvent } from '@/types/find-shows';

export type AboutItem = { title: string; text?: string };

/** What the official website says, section by section. */
export type OfficialAbout = {
  overview: string[];
  highlights: AboutItem[];
  audience: AboutItem[];
  sectors: string[];
  topics: AboutItem[];
  networking: AboutItem[];
};

export type AboutEdition = Pick<FindShowEvent, 'name' | 'startDate' | 'endDate'>;

export const emptyAbout = (): OfficialAbout => ({ overview: [], highlights: [], audience: [], sectors: [], topics: [], networking: [] });

export const hasOfficialAbout = (about: OfficialAbout) => Object.values(about).some((section) => section.length > 0);

// --- What the listing says ------------------------------------------------------

const EVENT_TYPES: [label: string, pattern: RegExp][] = [
  ['Trade Show', /\btrade ?-?shows?\b/i],
  ['Trade Fair', /\btrade ?-?fairs?\b/i],
  ['Exhibition', /\bexhibitions?\b|\bexpo\b|\bexposition\b/i],
  ['Conference', /\bconferences?\b/i],
  ['Congress', /\bcongress\b/i],
  ['Summit', /\bsummit\b/i],
  ['Forum', /\bforum\b/i],
  ['Symposium', /\bsymposium\b/i],
  ['Festival', /\bfestival\b/i],
];

/** The event's formats, only those its own name or listing states ("International conference & exhibition"). */
export function eventTypes(event: Pick<FindShowEvent, 'name' | 'description'>): string[] {
  const text = `${event.name}\n${event.description}`;
  return EVENT_TYPES.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
}

/** The catalog's industries; "General" only means nothing was recognised, so it is not one. */
export const eventIndustries = (event: Pick<FindShowEvent, 'categories'>): string[] => event.categories.filter((category) => category !== 'General');

// --- A page as headings, paragraphs and list entries ------------------------------

export type Block = { kind: 'heading' | 'text' | 'item'; level: number; text: string };

const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'big', 'cite', 'code', 'em', 'font', 'i', 'label', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'wbr']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track']);
const DROPPED = /<(script|style|noscript|svg|template|textarea|select|iframe)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi;
const CHROME_TAG = new Set(['nav', 'aside', 'footer', 'form', 'button', 'dialog']);
const CHROME_NAME =
  /^(?:site-?|main-?|global-?|page-?|top-?|primary-?|mobile-?|mega-?)?(?:nav|navbar|navigation|menu|footer|header|breadcrumbs?|sidebar)$|cookie|consent|popup|modal|newsletter|testimonial/i;

type Open = { tag: string; chrome: boolean };

/** A page's content in reading order, without menus, headers, footers, forms and dialogs. */
export function pageBlocks(html: string): Block[] {
  const source = html.slice(0, 3_000_000).replace(DROPPED, ' ');
  const blocks: Block[] = [];
  const stack: Open[] = [];
  let buffer = '';

  const flush = () => {
    // Decoded twice: some sites escape their own entities ("&amp;nbsp;").
    const text = decodeHtml(decodeHtml(buffer)).replace(/<[^>]*>/g, ' ').replace(/[\s\u200b\ufeff]+/g, ' ').trim();
    buffer = '';
    if (!text || stack.some((open) => open.chrome)) return;
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      const { tag } = stack[index];
      if (/^h[1-6]$/.test(tag)) {
        blocks.push({ kind: 'heading', level: Number(tag[1]), text });
        return;
      }
      if (tag === 'li') {
        blocks.push({ kind: 'item', level: 0, text });
        return;
      }
    }
    blocks.push({ kind: 'text', level: 0, text });
  };

  const token = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = token.exec(source))) {
    buffer += source.slice(last, match.index);
    last = token.lastIndex;
    const tag = match[2].toLowerCase();
    if (tag === 'br') {
      buffer += ' ';
      continue;
    }
    if (INLINE.has(tag)) continue;
    flush();
    if (VOID.has(tag) || /\/\s*$/.test(match[3])) continue;
    if (match[1]) {
      let index = stack.length - 1;
      while (index >= 0 && stack[index].tag !== tag) index -= 1;
      if (index >= 0) stack.length = index;
      continue;
    }
    // An unclosed <p> or <li> ends where the next one starts.
    if ((tag === 'p' || tag === 'li') && stack[stack.length - 1]?.tag === tag) stack.pop();
    const names = `${match[3].match(/\bclass\s*=\s*["']([^"']*)/i)?.[1] ?? ''} ${match[3].match(/\bid\s*=\s*["']([^"']*)/i)?.[1] ?? ''}`;
    const chrome =
      tag !== 'body' &&
      tag !== 'html' &&
      (CHROME_TAG.has(tag) ||
        (tag === 'header' && !stack.some((open) => /^(?:main|article|section|li)$/.test(open.tag))) ||
        names.split(/\s+/).some((name) => Boolean(name) && CHROME_NAME.test(name)));
    stack.push({ tag, chrome });
  }
  buffer += source.slice(last);
  flush();
  return blocks;
}

/** Function words that other European languages do not share ("in", "a", "on", "as" and "is" are left out for that reason). */
const ENGLISH = /^(?:the|and|of|to|for|with|you|your|our|from|that|this|will|by|are|their|about)$/;

/** Whether running text is English. The page is in English and nothing here translates, so other languages are left out. */
export function isEnglish(text: string) {
  const words = text.toLowerCase().match(new RegExp("[\\p{L}'’]+", 'gu')) ?? [];
  if (words.length < 5) return false;
  return words.filter((word) => ENGLISH.test(word)).length / words.length >= 0.12;
}

/**
 * Whether a page is in English, judged on its sentences. Lists of companies, speakers and product names say
 * nothing about the language, and on many pages they outnumber the sentences several times over.
 */
function isEnglishPage(blocks: Block[], html: string) {
  const prose = blocks.filter((block) => block.kind !== 'item' && block.text.split(' ').length >= 8);
  if (prose.length) return isEnglish(prose.map((block) => block.text).join(' '));
  return /^en\b/i.test(html.match(/<html[^>]*\blang\s*=\s*["']?([\w-]+)/i)?.[1] ?? '');
}

// --- Which text may be shown --------------------------------------------------------

/** Calls to action, prices, contact lines, site furniture and placeholders: never content. */
const NOT_CONTENT =
  /\b(?:tickets?|regist(?:er|ration)|sign(?:ing)? up|subscribe|newsletter|cookies?|privacy|terms (?:of|and|&)|copyright|all rights reserved|download|brochure|click|read more|learn more|find out more|view (?:all|more)|see (?:all|more)|book (?:a|your|now)|hotels?|parking|sponsors?|sponsorship|stand ?builders?|log ?in|contact us|enquir[ey]|get in touch|e-?mail|prices?|discounts?|admission|lorem ipsum|your content goes here|no content|loading|coming soon|follow us|faqs?|submit|thank you|thanks to|we trust it was|javascript|browser|opening (?:hours|times)|exhibit with us|why exhibit|as an exhibitor|your target audience|below|above|your brand|return on investment|roi|our (?:brand|company|products?|booth|stand|customers|clients)|i|my)\b|©|@|https?:|www\.|[£€$]\s?\d|\b(?:AED|USD|EUR|GBP|SAR|INR)\s?\d/i;

const YEAR = /\b20[0-4]\d\b/g;

const editionYears = (edition: AboutEdition) => [edition.startDate.slice(0, 4), edition.endDate.slice(0, 4)];

const namesOtherYear = (text: string, edition: AboutEdition) => (text.match(YEAR) ?? []).some((year) => !editionYears(edition).includes(year));

/**
 * Text naming another year is about another edition; text printing a date repeats the sidebar; a line ending
 * in a colon introduces something that would be missing here.
 */
const usable = (text: string, edition: AboutEdition) =>
  !/:\s*$/.test(text) &&
  !NOT_CONTENT.test(text) && !namesOtherYear(text, edition) && !findDateMentions(text, Number(editionYears(edition)[0])).length;

/** The leading sentences that may be shown, word for word, up to about `limit` characters. */
export function leadingText(text: string, edition: AboutEdition, limit: number) {
  const sentences = text.split(/([.!?]["”’)]*\s+)(?=["“‘(]?[A-Z0-9])/);
  let out = '';
  for (let index = 0; index < sentences.length; index += 2) {
    const sentence = `${sentences[index]}${sentences[index + 1] ?? ''}`;
    if (!usable(sentence, edition) || (out && out.length + sentence.length > limit)) break;
    out += sentence;
  }
  out = out.trim();
  return out.length <= limit * 1.5 ? out : '';
}

/** Bullets, numbering and shouting removed: "• MARKET EXPANSION" reads "Market Expansion". Short words may be acronyms. */
function cleanTitle(text: string) {
  const title = text
    .replace(new RegExp('^[^\\p{L}\\p{N}"“]+|^\\d+[.)]\\s+', 'u'), '')
    .replace(/[\s:;,–—-]+$/, '')
    .trim();
  if (!title.includes(' ') || title !== title.toUpperCase()) return title;
  return title.replace(new RegExp('\\p{L}{4,}', 'gu'), (word) => word[0] + word.slice(1).toLowerCase());
}

/** An entry's name. Questions are FAQ entries or teasers, and "what visitors say" introduces quotes. */
function asTitle(text: string, edition: AboutEdition) {
  const title = cleanTitle(text);
  if (/\?$/.test(title) || /\b(?:say|said|says)\b/i.test(title)) return null;
  return title.length >= 3 && title.length <= 90 && new RegExp('\\p{L}{2}', 'u').test(title) && usable(title, edition) ? title : null;
}

// --- Sections -----------------------------------------------------------------------

type SectionKind = 'audience' | 'sectors' | 'topics' | 'networking' | 'highlights' | 'about';

const NOT_A_SECTION =
  /\b(?:exhibitor (?:list|zone|manual|search)|why exhibit|to exhibit|exhibiting|past|previous|last year|who we|who are we|testimonials?|speakers?|partners?|awards?|news|press|blog|articles?|videos?|photos?|gallery|travel|venue)\b/;

const SECTION_PATTERNS: [SectionKind, RegExp][] = [
  [
    'audience',
    /\bwho (?:should|will|can|attends?|visits?|comes|is it for|is this for|you'?ll|you will|it'?s for|to expect)\b|\b(?:visitor|attendee|delegate|audience|buyer) profiles?\b|\btarget (?:audience|visitors?|groups?)\b|\bwho'?s (?:attending|it for|coming)\b/,
  ],
  [
    'sectors',
    /\b(?:industries|industry sectors?|sectors|(?:product|exhibit|exhibition|exhibitor|show|display) (?:category|categories|groups|sectors|segments|profiles?|areas|range|scope))\b|\bscope of exhibits?\b|\bexhibits? (?:scope|profile)\b|\brange of exhibits\b|\bon display\b/,
  ],
  ['topics', /^(?:[\w']+ ){0,4}(?:topics|themes|tracks|focus areas|subjects|technologies|(?:content|conference|seminar) (?:stages|theatres|theaters|streams))(?: (?:covered|include|\d{4}))*$/],
  [
    'networking',
    /\bnetworking\b|\bbusiness[- ]match(?:ing|making)\b|\bmatchmaking\b|\bhosted buyers?\b|\bmeet the buyers?\b|\bb2b meetings?\b|\bbusiness opportunities\b/,
  ],
  [
    'highlights',
    /\bhighlights\b|\bwhat'?s (?:on|new|happening|in store)\b|\bwhat to expect\b|\bwhat (?:can )?you(?: can|'?ll| will)? (?:discover|expect|see|find|experience)\b|\bwhy (?:visit|attend|you should (?:visit|attend)|join)\b|\breasons to (?:visit|attend|join)\b|\b(?:show|event|key|special) features\b|^features$|\battractions\b|\bactivities\b|\bthings to (?:do|see)\b/,
  ],
  ['about', /^(?:about|overview|event overview|show overview|the event|the show|introduction|welcome to|what is)\b/],
];

export function sectionKind(heading: string, edition: AboutEdition): SectionKind | null {
  const text = heading
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(new RegExp("[^\\p{L}\\p{N}' -]+", 'gu'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.length > 80 || NOT_A_SECTION.test(text) || namesOtherYear(text, edition)) return null;
  return SECTION_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

/** Where the section opened by the heading at `index` ends: the next heading of its level or above. */
function sectionEnd(blocks: Block[], index: number) {
  let end = index + 1;
  while (end < blocks.length && !(blocks[end].kind === 'heading' && blocks[end].level <= blocks[index].level)) end += 1;
  return end;
}

/** Sections whose sub-headings mean something on their own ("Schools"); elsewhere a heading needs its text. */
const NAMES_ALONE: SectionKind[] = ['audience', 'sectors', 'topics'];

/** "Join us", "Discover more": an invitation, not a kind of visitor. */
const INVITATION = /^(?:be|become|join|meet|discover|connect|get|find|explore|why|how|what|when|where|plan|start|see|learn|visit|make)\b/i;

/** "Everyone here is the real deal": a slogan under "Who you'll see", not a kind of visitor. */
const SLOGAN = /\b(?:is|are|was|everyone|here|top|breakdown|statistics|companies)\b/i;

/** The entries of one section: its sub-headings with the text directly under them, else its list entries. */
function sectionItems(blocks: Block[], kind: SectionKind, edition: AboutEdition): AboutItem[] {
  const items: AboutItem[] = [];
  const add = (title: string | null, text?: string) => {
    if (kind === 'audience' && title && (title.length > 50 || INVITATION.test(title) || SLOGAN.test(title) || title.toLowerCase().includes(edition.name.toLowerCase()))) return;
    if (title && !items.some((item) => item.title.toLowerCase() === title.toLowerCase())) items.push(text ? { title, text } : { title });
  };

  const levels = blocks.filter((block) => block.kind === 'heading').map((block) => block.level);
  if (levels.length) {
    const level = Math.min(...levels);
    blocks.forEach((block, index) => {
      // A sub-heading that is a section of its own is read as that section, not as an entry here.
      if (block.kind !== 'heading' || block.level !== level || sectionKind(block.text, edition)) return;
      const rest = blocks.slice(index + 1);
      const next = rest.findIndex((inner) => inner.kind === 'heading');
      const body = (next < 0 ? rest : rest.slice(0, next)).find((inner) => inner.kind === 'text' && inner.text.length >= 30);
      const text = body ? leadingText(body.text, edition, 260) : '';
      if (text || NAMES_ALONE.includes(kind)) add(asTitle(block.text, edition), text || undefined);
    });
    return items;
  }

  for (const block of blocks) {
    if (block.kind === 'item') {
      const named = block.text.match(/^([^:–—]{3,60})\s*[:–—]\s+(.{20,})$/);
      if (named) add(asTitle(named[1], edition), leadingText(named[2], edition, 260) || undefined);
      else add(asTitle(block.text, edition));
    } else if (/\s[•|·]\s/.test(block.text)) {
      // "Retail • Distribution • Licensing" written as one line.
      block.text.split(/\s+[•|·]\s+/).forEach((part) => add(asTitle(part, edition)));
    }
  }
  if (items.length) return items;

  // Entries written as paragraphs: "Compare Solutions in One Place: Evaluate brands side-by-side…". One alone is just a sentence.
  const named = blocks.flatMap((block) => {
    const match = block.kind === 'text' ? block.text.match(/^([^:.!?]{3,60}):\s+(.{20,})$/) : null;
    return match ? [match] : [];
  });
  if (named.length >= 2) named.forEach(([, title, text]) => add(asTitle(title, edition), leadingText(text, edition, 260) || undefined));
  return items;
}

/** An exhibitor's or visitor's own words. */
const TESTIMONIAL = /\bexceeded our\b|\bour (?:unique|expectations|team|participation|first time)\b|\b(?:helping|helped|allowed|enabled) us\b|\bfor us\b|\bwe (?:were|had|met|received|secured|exhibited)\b/i;

const paragraphs = (blocks: Block[], edition: AboutEdition, limit: number) =>
  blocks
    .filter((block) => block.kind === 'text' && block.text.length >= 60 && isEnglish(block.text) && !TESTIMONIAL.test(block.text))
    .map((block) => leadingText(block.text, edition, limit))
    .filter((text) => text.length >= 60);

const EVENT_WORD = 'event|show|exhibition|conference|expo|summit|fair|congress|forum|festival|symposium';
const STATES =
  "(?:is|are|was|has|offers?|brings?|brought|unites?|connects?|attracts?|provides?|welcomes?|showcases?|covers?|features?|gathers?|combines?|delivers?|serves?|takes|returns|hosts?|presents?|focus(?:es)?|aims?|allows?|helps?|gives?|stands?|remains?|enables?|explores?|creates?|celebrates?)";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds sentences that say what the event is: they open with its name, or with "this event", and go on to
 * state something. Organizer profiles, exhibitor quotes and blurbs for one corner of the show do not.
 * The site's own short name is the word it prints before the edition year ("FLAsia 2027").
 */
function describesEvent(blocks: Block[], edition: AboutEdition) {
  const year = editionYears(edition)[0];
  const names = [edition.name, ...edition.name
    .split(/[^A-Za-z0-9À-ž]+/)
    .filter((word) => word.length >= 4 && !new RegExp(`^(?:${EVENT_WORD}|international|world|global|annual|asia|europe|with|and)$`, 'i').test(word))];
  for (const block of blocks) {
    const short = block.kind === 'heading' ? block.text.match(new RegExp(`\\b([A-Z][\\w&!-]{3,})(?: [A-Z]\\w+)? ${year}\\b`))?.[1] : undefined;
    if (short && !new RegExp(`^(?:${EVENT_WORD}|january|february|march|april|june|july|august|september|october|november|december)$`, 'i').test(short)) names.push(short);
  }
  const named = names.length ? `(?:the )?(?:[\\w&-]+ )?(?:${Array.from(new Set(names)).map(escaped).join('|')})\\b(?: [\\w&,'’-]+){0,6}?` : null;
  const generic = `(?:the|this|our) (?:[\\w-]+ ){0,3}(?:${EVENT_WORD})`;
  const pattern = new RegExp(`(?:^|[.!?]["”’)]*\\s+)(?:${named ? `${named}|` : ''}${generic}) ${STATES}\\b`, 'i');
  return (text: string) => {
    const match = text.match(pattern);
    return Boolean(match) && !/\b(?:awards?|zone|theatre|stage|village|pavilion|program(?:me)?|incubator)\b/i.test(match![0]);
  };
}

/**
 * The entries of a heading with nothing of its own under it, when the page prints them as headings of the
 * same level ("Content Stages", then "Teaching & Learning", "Higher Education Theatre", …). The next such bare
 * heading ("Solution Zones") opens another group.
 */
function flatEntries(blocks: Block[], index: number, kind: SectionKind, edition: AboutEdition): AboutItem[] {
  const { level } = blocks[index];
  let end = index + 1;
  while (end < blocks.length) {
    const block = blocks[end];
    if (block.kind === 'heading' && (block.level < level || (block.level === level && (blocks[end + 1]?.kind === 'heading' || sectionKind(block.text, edition))))) break;
    end += 1;
  }
  const items = sectionItems(blocks.slice(index + 1, end), kind, edition).filter((item) => item.text);
  return items.length >= 3 ? items : [];
}

/** The description a page publishes about itself, when it may be shown. */
export function metaDescription(html: string, edition: AboutEdition): string {
  const tag = (html.match(/<meta\b[^>]*>/gi) ?? []).find((meta) => /\b(?:name|property)\s*=\s*["'](?:og:)?description["']/i.test(meta));
  const content = tag?.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const text = decodeHtml(decodeHtml(content?.[1] ?? content?.[2] ?? '')).replace(/\s+/g, ' ').trim();
  const shown = isEnglish(text) ? leadingText(text, edition, 600) : '';
  return shown.length >= 60 ? shown : '';
}

/** Official text of one page, section by section. */
export function readAboutPage(html: string, edition: AboutEdition): OfficialAbout {
  const about = emptyAbout();
  const blocks = pageBlocks(html);
  if (!isEnglishPage(blocks, html)) return about;

  const describes = describesEvent(blocks, edition);

  blocks.forEach((block, index) => {
    if (block.kind !== 'heading') return;
    const kind = sectionKind(block.text, edition);
    // A page's main title spans the whole page: as "business opportunities" it would claim everything on it.
    if (!kind || (kind === 'networking' && block.level === 1)) return;
    const body = blocks.slice(index + 1, sectionEnd(blocks, index));

    if (kind === 'about') {
      about.overview.push(...paragraphs(body, edition, 600).filter(describes));
      return;
    }
    const items = kind === 'topics' && !body.length ? flatEntries(blocks, index, kind, edition) : sectionItems(body, kind, edition);
    if (kind === 'sectors') {
      const tags = items.map((item) => item.title).filter((title) => title.length <= 60);
      if (tags.length >= 3) about.sectors.push(...tags);
      return;
    }
    if (items.length >= 2 || items[0]?.text) {
      about[kind].push(...items);
      return;
    }
    // No list, but the section opens with a paragraph that answers its own heading.
    const [text] = paragraphs(body, edition, 360);
    const title = cleanTitle(block.text);
    if (text && title && usable(title, edition)) about[kind].push({ title, text });
  });

  if (!about.overview.length) {
    about.overview = paragraphs(blocks, edition, 600).filter(describes);
  }
  return about;
}

// --- Putting pages together -----------------------------------------------------------

const keyOf = (text: string) => text.toLowerCase().replace(new RegExp('[^\\p{L}\\p{N}]+', 'gu'), '');

const NETWORKING = /\bnetwork(?:ing)?\b|\b(?:professional|business|meaningful|valuable) connections\b|\bbusiness opportunities\b|\bbusiness[- ]match|\bmatchmaking\b|\bhosted buyers?\b/i;

/** Pages combined, most specific first; nothing is said twice, within a section or across them. */
export function mergeAbout(pages: OfficialAbout[]): OfficialAbout {
  const merged = emptyAbout();
  const said = new Set<string>();
  const fresh = (text: string) => {
    const key = keyOf(text);
    if (!key || said.has(key)) return false;
    said.add(key);
    return true;
  };
  const addItems = (kind: 'audience' | 'topics' | 'networking', items: AboutItem[]) => {
    for (const item of items) if (fresh(item.title) && (!item.text || fresh(item.text))) merged[kind].push(item);
  };

  for (const page of pages) {
    addItems('audience', page.audience);
    addItems('topics', page.topics);
    addItems('networking', page.networking);
    addItems('networking', page.highlights.filter((item) => NETWORKING.test(item.title)));
    for (const sector of page.sectors) if (fresh(sector)) merged.sectors.push(sector);
  }

  // A text can be both an overview paragraph and a highlight. The overview takes one such text when it has
  // nothing else to open with; the rest stay with the highlights.
  const highlights = pages.flatMap((page) => page.highlights.filter((item) => !NETWORKING.test(item.title)));
  const answered = [...merged.audience, ...merged.topics, ...merged.networking];
  const repeats = (paragraph: string, items: AboutItem[]) => items.some((item) => item.text && keyOf(paragraph).includes(keyOf(item.text)));
  for (const page of pages) {
    for (const text of page.overview) {
      if (merged.overview.length >= 3 || repeats(text, answered)) continue;
      if (merged.overview.length && repeats(text, highlights)) continue;
      if (fresh(text)) merged.overview.push(text);
    }
  }
  for (const item of highlights) {
    if (item.text && merged.overview.some((paragraph) => keyOf(paragraph).includes(keyOf(item.text!)))) continue;
    if (fresh(item.title) && (!item.text || fresh(item.text))) merged.highlights.push(item);
  }

  return {
    overview: merged.overview,
    highlights: merged.highlights.slice(0, 6),
    audience: merged.audience.slice(0, 10),
    sectors: merged.sectors.slice(0, 18),
    topics: merged.topics.slice(0, 10),
    networking: merged.networking.slice(0, 5),
  };
}

// --- What the tab shows -----------------------------------------------------------------

export type EventAboutContent = OfficialAbout & { types: string[] };

/** What the listing page states besides its description. */
export type ListingFacts = { industries?: string[]; audience?: string | null };

/**
 * The tab's content: the catalog listing first, then what the official website adds to it. `official` is
 * null while the website is being read, or when it could not be.
 */
export function aboutContent(
  event: Pick<FindShowEvent, 'name' | 'startDate' | 'endDate' | 'description' | 'webDescription' | 'categories'>,
  listingDescription: string | null,
  official: OfficialAbout | null,
  facts: ListingFacts = {}
): EventAboutContent {
  const about = official ?? emptyAbout();
  const listing = (listingDescription || event.description).trim();
  const overview = listing ? [listing] : [];
  const more = about.overview.length ? about.overview : isEnglish(event.webDescription) ? [leadingText(event.webDescription, event, 600)] : [];
  for (const text of more) {
    const key = keyOf(text);
    if (key && !overview.some((known) => keyOf(known).includes(key) || key.includes(keyOf(known)))) overview.push(text);
  }
  // The listing's own industries are more exact than the catalog categories worked out from its text.
  const industries = facts.industries?.length ? facts.industries : eventIndustries(event);
  const named = new Set(industries.map(keyOf));
  return {
    ...about,
    overview,
    audience: about.audience.length || !facts.audience ? about.audience : [{ title: facts.audience }],
    sectors: [...industries, ...about.sectors.filter((sector) => !named.has(keyOf(sector)))],
    types: eventTypes(event),
  };
}
