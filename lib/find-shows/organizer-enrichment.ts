/**
 * Rules for filling data/find-shows-organizers.json from organizers' own websites.
 *
 * Pure functions only (no network, no disk), shared by scripts/organizers/enrich.mjs and tested offline in
 * tests/integration/organizer-enrichment.test.ts. The contract matches lib/find-shows/organizers.ts:
 * read, never infer. A site counts as an organizer's only when the site names itself that organizer, and an
 * event counts as that organizer's only when one of the two official sites says so. Everything else stays null.
 */
import { decodeHtml, htmlToLines } from '@/lib/exhibitors/locations';

/* -------------------------------------------------------------------------- */
/* Domains                                                                     */
/* -------------------------------------------------------------------------- */

/** Second-level public suffixes common in the catalog ("co.uk", "com.cn" …). */
const TWO_LEVEL_SUFFIXES = new Set(
  (
    'co.uk org.uk ac.uk gov.uk me.uk ltd.uk plc.uk com.au net.au org.au co.nz org.nz com.cn net.cn org.cn com.hk org.hk ' +
    'com.tw org.tw co.jp or.jp ne.jp co.kr or.kr com.sg org.sg com.my com.ph com.vn com.tr org.tr gen.tr com.br org.br ' +
    'com.ar com.mx org.mx com.co com.pe com.ec com.uy com.py com.bo com.ve co.in org.in net.in com.pk org.pk com.bd ' +
    'com.lk com.np co.id or.id ac.id co.th or.th co.za org.za com.ng com.eg com.sa com.qa com.kw com.om com.bh co.il ' +
    'org.il com.ua org.ua com.ru com.pl com.gr com.cy co.ke co.tz com.gh co.ma com.tn com.dz com.lb com.jo com.kz co.at'
  ).split(' ')
);

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  // "mailto:", "tel:", "javascript:" … — a scheme without "//" is not a web address ("host:8080" is).
  if (/^[a-z][a-z0-9+.-]*:(?!\/\/|\d)/i.test(url.trim())) return null;
  try {
    const parsed = new URL(/^[a-z]+:\/\//i.test(url) ? url : `http://${url}`);
    if (!/^https?:$/.test(parsed.protocol)) return null;
    return parsed.hostname.toLowerCase().replace(/^www\d?\./, '').replace(/\.$/, '');
  } catch {
    return null;
  }
}

/** "asia.bettshow.com" → "bettshow.com", "events.fiera.co.uk" → "fiera.co.uk". */
export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/^www\d?\./, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = parts.slice(-2).join('.');
  return TWO_LEVEL_SUFFIXES.has(lastTwo) ? parts.slice(-3).join('.') : lastTwo;
}

const FREE_MAIL =
  /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|gmx|web|t-online|mail|email|inbox|yandex|rambler|qq|163|126|139|sina|sohu|foxmail|aliyun|naver|daum|hanmail|rediffmail|libero|virgilio|tiscali|orange|wanadoo|free|laposte|sfr|seznam|wp|o2|interia|onet|abv|bigpond|optusnet|shaw|rogers|sympatico|comcast|verizon|att|sbcglobal|bellsouth|btinternet|sky|protonmail|proton|zoho|tutanota|hushmail|lycos|terra|uol|bol|ig|cantv|prodigy|superonline|ttnet|netvigator|singnet|pacific|tm|streamyx|vsnl|eth|emirates|batelco|omantel|link)\./;

export function isFreeMailDomain(domain: string): boolean {
  return FREE_MAIL.test(domain.toLowerCase().replace(/^mail\./, ''));
}

/**
 * Hosts that hold many unrelated organisations' pages. Matching an event to an organizer by one of these
 * would attach the wrong company to every other show on it, so they never count as anyone's domain.
 */
const SHARED_HOSTS =
  /(^|\.)(facebook|fb|instagram|linkedin|twitter|x|youtube|google|goo|sites\.google|eventbrite|meetup|wix|wixsite|weebly|wordpress|blogspot|blogger|squarespace|jimdo|webnode|tumblr|medium|github|bit|tinyurl|linktr|10times|eventseye|allevents|conferenceindex|expodatabase|tradefairdates|auma|ufi|messe|nferias|fairs|biztradeshows|eventbrite|ticketmaster|wechat|weibo|vk|ok|t|wa|whatsapp|telegram|line|tiktok|pinterest|issuu|calameo|dropbox|amazonaws|cloudfront|azurewebsites|herokuapp|netlify|vercel|godaddysites|mystrikingly|site123|yolasite|webs|tilda|taplink)\.[a-z.]+$/;

export function isSharedHost(host: string): boolean {
  // A real organizer on messe.de / fairs.org would still pass via its own subdomain's identity check;
  // the bare shared hosts never count.
  return SHARED_HOSTS.test(host.toLowerCase());
}

/* -------------------------------------------------------------------------- */
/* Names                                                                       */
/* -------------------------------------------------------------------------- */

const LEGAL_FORMS = new Set(
  (
    'ltd limited inc incorporated llc llp lp plc pvt pte pty gmbh mbh ag kg ohg ug ev sarl sas sasu sa srl spa sl slu ' +
    'bv nv cv oy ab as asa aps sro spzoo zoo kft zrt rt doo ad ood eood jsc ojsc cjsc pjsc ooo zao oao tov llp co corp ' +
    'corporation company cie sociedad societa kk tbk bhd sdn fze fzco fzllc wll spc saog saoc ltda eireli me sae'
  ).split(' ')
);

/** Words that say what an organizer does, not who it is: never enough on their own to match a site. */
const GENERIC = new Set(
  (
    'the and und et y e of de du des la le les del della di da do das dos der die den van von group groupe gruppo grupo ' +
    'international internacional internationale intl global world worldwide exhibition exhibitions exhibit exposition ' +
    'expositions expo expos fair fairs fiera fiere feria ferias foire foires messe messen trade show shows event events ' +
    'evenements eventi eventos conference conferences congress congresses convention conventions centre center ' +
    'organization organisation organizer organiser organizing organising management services service media marketing ' +
    'promotion promotions communications communication consulting holding holdings enterprises enterprise industries ' +
    'industrial industry business association society federation chamber council institute foundation agency network ' +
    'partners associates solutions ventures venture new national exhibitors co ltd meeting meetings summit summits ' +
    'forum forums festival festivals salon salons salone salones week weeks awards'
  ).split(' ')
);

export function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\b([a-z])\.(?=[a-z]\.)/g, '$1') // "s.r.l." → "srl"
    .replace(/\./g, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token && !LEGAL_FORMS.has(token));
}

/** The tokens that identify this organizer; generic ones only if nothing else is left. */
export function distinctiveTokens(name: string): string[] {
  const tokens = nameTokens(name);
  const distinctive = tokens.filter((token) => !GENERIC.has(token) && token.length >= 2);
  return distinctive.length ? distinctive : tokens.filter((token) => token.length >= 3);
}

/** Country and region words: "Diversified Exhibitions Australia" is not named by finefoodaustralia.com.au. */
const PLACE_WORDS = new Set(
  (
    'africa asia europe america americas latam latin middle east west north south central pacific gulf arab arabia ' +
    'nordic scandinavia baltic balkan caribbean oceania mena gcc emea apac india china japan korea australia canada ' +
    'usa us uk britain british england german germany france french italy italia spain espana mexico brazil brasil ' +
    'russia turkey turkiye poland polska vietnam thailand malaysia indonesia singapore philippines pakistan ' +
    'bangladesh egypt nigeria kenya dubai uae saudi qatar iran israel greece portugal netherlands holland belgium ' +
    'switzerland austria sweden norway denmark finland ireland hongkong taiwan argentina chile colombia peru'
  ).split(' ')
);

/**
 * True when a domain label carries a word that names this organizer: a distinctive word of its name or its
 * acronym, not a legal form, generic trade word or place. Show sites that only share "business", "expo" or
 * "australia" with their organizer do not qualify.
 */
export function labelCarriesName(organizerName: string, label: string): boolean {
  const words = nameTokens(organizerName).filter((token) => !GENERIC.has(token) && !PLACE_WORDS.has(token) && token.length >= 3);
  const acronyms = [acronym(organizerName), ...organizerName.split(/[\s(),]+/).filter((w) => /^[A-Z]{2,8}$/.test(w)).map((w) => w.toLowerCase())];
  const flat = label.toLowerCase().replace(/-/g, '');
  return words.some((word) => flat.includes(word)) || acronyms.some((a) => a.length >= 2 && (flat === a || flat.startsWith(a) && a.length >= 3));
}

/** Identity evidence that came from a copyright line: a show site's footer credit, not its own name. */
export function isCopyrightEvidence(evidence: string): boolean {
  return /©|\(c\)|copyright|all rights|rights reserved|tous droits|derechos reservados|alle rechte|tutti i diritti/i.test(evidence);
}

function acronym(name: string): string {
  return nameTokens(name)
    .filter((token) => !['and', 'of', 'the', 'de', 'et', 'y', 'und', 'di', 'la', 'le'].includes(token))
    .map((token) => token[0])
    .join('');
}

function compact(text: string): string {
  return nameTokens(text).join('');
}

export type IdentityMatch = { strength: 'strong' | 'medium' | 'none'; evidence: string };

/**
 * Does a website name itself this organizer?
 *
 * `identities` are what the site says it is: schema.org Organization name, og:site_name, the copyright line,
 * the <title>. Strong: every distinctive token of the organizer's name appears in one of them, or the compact
 * name (or a ≥3-letter acronym in a parenthesis or the domain) is the domain label. Medium: the domain label
 * carries the leading distinctive token and the identities carry at least half the tokens. Anything less is
 * no match — a show's site printing a sponsor's name must not become that sponsor's site.
 */
export function matchIdentity(organizerName: string, identities: string[], host: string): IdentityMatch {
  const tokens = distinctiveTokens(organizerName);
  if (!tokens.length) return { strength: 'none', evidence: 'organizer name has no usable tokens' };
  const label = registrableDomain(host).split('.')[0].replace(/-/g, '');
  const texts = identities.filter(Boolean).map((text) => ` ${nameTokens(decodeHtml(text)).join(' ')} `);

  for (const [index, text] of Array.from(texts.entries())) {
    if (tokens.every((token) => text.includes(` ${token} `)) && (tokens.length > 1 || tokens[0].length >= 4 || text.trim() === tokens[0])) {
      return { strength: 'strong', evidence: `site identifies as "${identities[index].trim().slice(0, 120)}"` };
    }
  }

  // The domain spells the name, possibly without its trailing generic words: "RX Global Events" ↔ rxglobal.com.
  const all = nameTokens(organizerName);
  const spellings = new Set([tokens.join('')]);
  for (let end = all.length; end > 0; end -= 1) {
    spellings.add(all.slice(0, end).join(''));
    if (!GENERIC.has(all[end - 1])) break;
  }
  const spelled = Array.from(spellings).find((spelling) => spelling.length >= 5 && label === spelling);
  if (spelled) return { strength: 'strong', evidence: `domain ${host} spells the organizer's name` };
  // "Tüyap Fairs and Exhibitions Organization" ↔ tuyap.com.tr; "Ifema (Feria de Madrid)" ↔ ifema.es
  const parenthesised = organizerName.match(/\(([^)]+)\)/)?.[1];
  const acronyms = [acronym(organizerName), parenthesised ? acronym(parenthesised) : '', ...organizerName.split(/[\s(),]+/).filter((w) => /^[A-Z]{3,8}$/.test(w)).map((w) => w.toLowerCase())];
  if (acronyms.some((a) => a.length >= 3 && label === a) && texts.some((text) => tokens.some((token) => text.includes(` ${token} `)))) {
    return { strength: 'strong', evidence: `domain ${host} is the organizer's acronym and the site names it` };
  }

  // Medium: the domain carries the leading token and every token is on the domain or in what the site calls
  // itself. "Informa Markets" is not matched by informa.com, which never says "markets".
  const lead = tokens.find((token) => token.length >= 4);
  if (lead && label.includes(lead)) {
    const found = tokens.filter((token) => texts.some((text) => text.includes(` ${token} `)));
    if (found.length && tokens.every((token) => label.includes(token) || found.includes(token))) {
      return { strength: 'medium', evidence: `domain ${host} carries "${lead}" and the site names ${found.join(', ')}` };
    }
  }
  return { strength: 'none', evidence: `site at ${host} does not identify as ${organizerName}` };
}

/* -------------------------------------------------------------------------- */
/* Reading a page                                                              */
/* -------------------------------------------------------------------------- */

export type LdOrganization = {
  name: string | null;
  legalName: string | null;
  logo: string | null;
  telephone: string | null;
  email: string | null;
  sameAs: string[];
  url: string | null;
};

const ORG_TYPES = /^(Organization|Corporation|LocalBusiness|ProfessionalService|NGO|GovernmentOrganization|EducationalOrganization|OnlineBusiness)$/;

function asArray<T>(value: T | T[] | null | undefined): T[] {
  return value == null ? [] : Array.isArray(value) ? value : [value];
}

function ldText(value: unknown): string | null {
  if (typeof value === 'string') return decodeHtml(value).trim() || null;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return ldText(object.url ?? object.contentUrl ?? object['@id'] ?? object.name ?? null);
  }
  return null;
}

function ldNodes(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  for (const match of Array.from(html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1].trim().replace(/^<!--|-->$/g, ''));
    } catch {
      continue;
    }
    const stack = asArray(parsed as Record<string, unknown> | Record<string, unknown>[]);
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      nodes.push(node);
      for (const key of ['@graph', 'organizer', 'publisher', 'provider', 'author', 'brand', 'parentOrganization']) {
        for (const child of asArray(node[key] as Record<string, unknown>)) if (child && typeof child === 'object') stack.push(child as Record<string, unknown>);
      }
    }
  }
  return nodes;
}

/** schema.org Organization blocks on the page (the site's own and any it names as organizer). */
export function extractLdOrganizations(html: string): LdOrganization[] {
  return ldNodes(html)
    .filter((node) => asArray(node['@type'] as string).some((type) => typeof type === 'string' && ORG_TYPES.test(type)))
    .map((node) => ({
      name: ldText(node.name),
      legalName: ldText(node.legalName),
      logo: ldText(asArray(node.logo)[0] ?? asArray(node.image)[0] ?? null),
      telephone: ldText(node.telephone ?? asArray(node.contactPoint as Record<string, unknown>[])[0]?.telephone ?? null),
      email: ldText(node.email ?? asArray(node.contactPoint as Record<string, unknown>[])[0]?.email ?? null)?.replace(/^mailto:/i, '') ?? null,
      sameAs: asArray(node.sameAs as string).filter((url): url is string => typeof url === 'string'),
      url: ldText(node.url),
    }));
}

function metaContent(html: string, property: string): string | null {
  const re = new RegExp(
    `<meta\\b[^>]*(?:property|name)=["']${property}["'][^>]*content=["']([^"']*)["']|<meta\\b[^>]*content=["']([^"']*)["'][^>]*(?:property|name)=["']${property}["']`,
    'i'
  );
  const match = html.match(re);
  return match ? decodeHtml(match[1] ?? match[2] ?? '').trim() || null : null;
}

/** What the site says it is: Organization names, og:site_name, copyright lines, the title. */
export function extractIdentities(html: string): string[] {
  const identities: string[] = [];
  for (const org of extractLdOrganizations(html)) identities.push(org.legalName ?? '', org.name ?? '');
  identities.push(metaContent(html, 'og:site_name') ?? '', metaContent(html, 'application-name') ?? '');
  identities.push(decodeHtml(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' '));
  for (const line of htmlToLines(html)) {
    const copyright = line.match(/(?:©|\(c\)|copyright)\s*(?:\d{4}\s*(?:[-–]\s*\d{4})?\s*)?(?:by\s+)?([^|•·]{3,120})/i);
    if (copyright) identities.push(copyright[1]);
  }
  return Array.from(new Set(identities.map((value) => value.trim()).filter(Boolean)));
}

const ORGANISED_BY =
  /(organi[sz]ed\s+by|organi[sz]er|organi[sz]ers|an?\s+event\s+(?:by|of|from)|brought\s+to\s+you\s+by|produced\s+by|presented\s+by|powered\s+by|organisateur|organis[ée]\s+par|veranstalter|veranstaltet\s+von|organizzat[oa]\s+da|organizzatore|organizado\s+por|organizador|organizacja|organizator|organizátor|düzenleyen|düzenleyici|organisator|georganiseerd\s+door|主办|主辦|主催|주최|организатор)/i;

export type OrganiserLink = { url: string; context: string };

/** Links the page prints as its organizer's ("Organised by <a href=…>"). */
export function extractOrganiserLinks(html: string, baseUrl: string): OrganiserLink[] {
  const results: OrganiserLink[] = [];
  const seen = new Set<string>();
  for (const match of Array.from(html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi))) {
    const index = match.index ?? 0;
    // Only the text since the previous link: "Organised by <a>X</a> <a>Tickets</a>" credits X, not Tickets.
    const window = html.slice(Math.max(0, index - 400), index);
    const lastClose = window.toLowerCase().lastIndexOf('</a>');
    const before = htmlToLines(lastClose >= 0 ? window.slice(lastClose + 4) : window).join(' ').slice(-120);
    const inner = htmlToLines(match[2]).join(' ') || (match[2].match(/alt=["']([^"']+)["']/i)?.[1] ?? '');
    if (!ORGANISED_BY.test(before) && !ORGANISED_BY.test(inner)) continue;
    let url: URL;
    try {
      url = new URL(decodeHtml(match[1]), baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    // The organizer is another site; a same-site link is the show's own "About the organiser" page.
    if (hostOf(url.toString()) === hostOf(baseUrl)) continue;
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ url: key, context: `${before} ${inner}`.replace(/\s+/g, ' ').trim().slice(-200) });
  }
  return results;
}

/** Every host the page links to, without www. */
export function linkedHosts(html: string, baseUrl: string): Set<string> {
  const hosts = new Set<string>();
  for (const match of Array.from(html.matchAll(/href=["']([^"'#\s]+)["']/gi))) {
    try {
      const host = hostOf(new URL(decodeHtml(match[1]), baseUrl).toString());
      if (host) hosts.add(host);
    } catch {
      /* ignore */
    }
  }
  return hosts;
}

/* -------------------------------------------------------------------------- */
/* Contact fields                                                              */
/* -------------------------------------------------------------------------- */

/** "https://uk.linkedin.com/company/hyve-group-limited/about" → "https://www.linkedin.com/company/hyve-group-limited/" */
export function normalizeLinkedInCompany(url: string): string | null {
  const match = decodeHtml(url).match(/^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(company|showcase|school)\/([^/?#"'\s]+)/i);
  if (!match) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[2]).toLowerCase();
  } catch {
    return null;
  }
  if (!slug || /^(\d+|login|signup)$/.test(slug)) return null;
  return `https://www.linkedin.com/${match[1].toLowerCase()}/${encodeURIComponent(slug)}/`;
}

/**
 * The organizer's LinkedIn company page, as linked from its own site. Only links the site itself publishes
 * are used — linkedin.com is never requested. Several different companies linked → the one whose slug
 * carries the organizer's name, else none (ambiguous).
 */
export function pickLinkedIn(urls: string[], organizerName: string): string | null {
  const counts = new Map<string, number>();
  for (const url of urls) {
    const normalized = normalizeLinkedInCompany(url);
    if (normalized) counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  // A show's own showcase page, or a partner's, is not the organizer's: the slug must carry its name.
  const tokens = distinctiveTokens(organizerName);
  const named = Array.from(counts.keys()).filter((url) => {
    const slug = decodeURIComponent(url.split('/').slice(-2)[0]).normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    const segments = slug.split(/[^a-z0-9]+/);
    const joined = segments.join('');
    return tokens.some((token) => segments.includes(token) || (token.length >= 4 && joined.includes(token))) || (acronym(organizerName).length >= 3 && segments.includes(acronym(organizerName)));
  });
  return named.length === 1 ? named[0] : null;
}

export function linkedInLinks(html: string): string[] {
  return Array.from(html.matchAll(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|showcase|school)\/[^"'\s<>?#]+/gi)).map((m) => m[0]);
}

/** A phone number as printed, tidied; null when it is not plausibly one. */
export function normalizePhone(raw: string): string | null {
  const text = decodeHtml(raw).replace(/^tel:/i, '').replace(/%20/g, ' ').replace(/\s*\(0\)\s*/, ' ').replace(/[\u00a0\s]+/g, ' ').trim();
  if (!/^\+?[\d\s().\-/]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  if (/^(\d)\1+$/.test(digits)) return null;
  return text.replace(/\s*[-/.]\s*/g, ' ').replace(/\s+/g, ' ').replace(/^00(?=\d)/, '+').trim();
}

const PHONE_LABEL = /(?:^|\b)(?:tel|tél|telephone|téléphone|telefon|telefono|teléfono|telefone|phone|ph|call us|t)\s*[.:]\s*(\+?[\d][\d\s().\-/]{6,22}\d)/i;

/** Phones the page publishes: tel: links, then numbers printed after a "Tel:" label. */
export function extractPhones(html: string): string[] {
  const phones: string[] = [];
  for (const match of Array.from(html.matchAll(/href=["']tel:([^"']+)["']/gi))) {
    const phone = normalizePhone(match[1]);
    if (phone) phones.push(phone);
  }
  for (const line of htmlToLines(html)) {
    const match = line.match(PHONE_LABEL);
    const phone = match ? normalizePhone(match[1]) : null;
    if (phone) phones.push(phone);
  }
  return phones;
}

const ROLE_MAILBOX =
  /^(info|information|contact|contacts|contactus|hello|hi|enquiries|enquiry|inquiries|inquiry|office|mail|email|general|sales|marketing|events?|expo|exhibit|exhibitors?|exhibition|visitors?|press|media|pr|admin|administration|reception|support|service|customerservice|team|business|bd|partnerships?|sponsorship|booking|bookings|register|registration|secretariat|congress|conference|fair|messe|kontakt|kontakte|anfrage|contacto|contato|contatti|informazioni|iletisim|bilgi|biuro|kancelaria|ventas|comercial|commercial|vertrieb)([._-]?[a-z0-9]{0,12})?$/i;

export function isRoleMailbox(email: string): boolean {
  return ROLE_MAILBOX.test(email.split('@')[0]);
}

/**
 * The organizer's business email: a role mailbox (info@, contact@, sales@ …) on one of its own domains.
 * Personal addresses are left out on purpose — the page shows a company contact, not an employee's inbox.
 */
export function pickBusinessEmail(emails: string[], ownDomains: string[]): string | null {
  const own = new Set(ownDomains.map((domain) => registrableDomain(domain)));
  const candidates = emails
    .map((email) => decodeHtml(email).replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase())
    .filter((email) => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))
    .filter((email) => own.has(registrableDomain(email.split('@')[1])))
    .filter(isRoleMailbox);
  if (!candidates.length) return null;
  const counts = new Map<string, number>();
  for (const email of candidates) counts.set(email, (counts.get(email) ?? 0) + 1);
  const rank = (email: string) => (/^(info|contact|hello|enquiries|inquiries|office|mail|general)\b/.test(email) ? 0 : 1);
  return Array.from(counts.entries()).sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1])[0][0];
}

export function extractEmails(html: string): string[] {
  const emails: string[] = [];
  for (const match of Array.from(html.matchAll(/href=["']mailto:([^"'?]+)/gi))) emails.push(match[1]);
  for (const match of Array.from(htmlToLines(html).join('\n').matchAll(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi))) emails.push(match[0]);
  return emails;
}

/**
 * The most common phone across the organizer's pages, preferring the contact page's. One number seen once
 * on a page that prints several is not enough to call it the company's.
 */
export function pickPhone(byPage: Array<{ kind: string; phones: string[] }>, ldPhone: string | null): string | null {
  if (ldPhone) {
    const phone = normalizePhone(ldPhone);
    if (phone) return phone;
  }
  const counts = new Map<string, { phone: string; score: number }>();
  for (const page of byPage) {
    for (const [index, phone] of Array.from(page.phones.entries())) {
      const key = phone.replace(/\D/g, '').replace(/^00/, '');
      const entry = counts.get(key) ?? { phone, score: 0 };
      entry.score += (page.kind === 'contact' ? 3 : page.kind === 'home' ? 2 : 1) + (index === 0 ? 1 : 0);
      if (phone.startsWith('+') && !entry.phone.startsWith('+')) entry.phone = phone;
      counts.set(key, entry);
    }
  }
  const ranked = Array.from(counts.values()).sort((a, b) => b.score - a.score);
  if (!ranked.length) return null;
  // Several numbers, none repeated or on the contact page: no way to tell which is the company's.
  if (ranked.length > 1 && (ranked[0].score < 3 || ranked[0].score === ranked[1].score)) return null;
  return ranked[0].phone;
}

/** Country calling codes for the offices the registry holds most often. */
const CALLING_CODES: Record<string, string> = {
  'United Kingdom': '44', 'United States': '1', Canada: '1', France: '33', Germany: '49', Italy: '39', Spain: '34',
  Netherlands: '31', Belgium: '32', Switzerland: '41', Austria: '43', Poland: '48', 'Czech Republic': '420', Czechia: '420',
  Sweden: '46', Norway: '47', Denmark: '45', Finland: '358', Portugal: '351', Ireland: '353', Greece: '30', Turkey: '90',
  Russia: '7', Ukraine: '380', China: '86', 'Hong Kong': '852', Taiwan: '886', Japan: '81', 'South Korea': '82', Korea: '82',
  India: '91', Pakistan: '92', Bangladesh: '880', 'Sri Lanka': '94', Singapore: '65', Malaysia: '60', Thailand: '66',
  Vietnam: '84', Indonesia: '62', Philippines: '63', Australia: '61', 'New Zealand': '64', Brazil: '55', Argentina: '54',
  Mexico: '52', Colombia: '57', Chile: '56', Peru: '51', 'South Africa': '27', Nigeria: '234', Kenya: '254', Egypt: '20',
  Morocco: '212', 'United Arab Emirates': '971', 'Saudi Arabia': '966', Qatar: '974', Israel: '972', Hungary: '36',
  Romania: '40', Bulgaria: '359', Serbia: '381', Croatia: '385', Slovenia: '386', Slovakia: '421', Lithuania: '370',
  Latvia: '371', Estonia: '372', Kazakhstan: '7', Iran: '98',
};

/**
 * False when a phone printed with an international code plainly belongs to another country than the office:
 * a Beijing number beside a London headquarters is a branch's, not the company's.
 */
export function phoneFitsOffice(phone: string, country: string | null | undefined): boolean {
  if (!country) return true;
  const own = CALLING_CODES[country];
  if (!own) return true;
  const digits = phone.replace(/\D/g, '');
  const international = phone.trim().startsWith('+') || phone.trim().startsWith('00') || (digits.length >= 11 && !digits.startsWith('0'));
  if (!international) return true;
  const body = digits.replace(/^00/, '');
  if (body.startsWith(own)) return true;
  return !Object.values(CALLING_CODES).some((code) => code !== own && body.startsWith(code));
}

/** Country-code TLDs sold worldwide as generic names: they say nothing about where a company sits. */
const GENERIC_CCTLDS = new Set('co io me tv ai cc ws fm ly to gg la sh ac am im sx nu vc gl'.split(' '));

const COUNTRY_ALIASES: Record<string, string> = {
  usa: 'united states', 'united states of america': 'united states', us: 'united states', uk: 'united kingdom',
  'great britain': 'united kingdom', england: 'united kingdom', scotland: 'united kingdom', wales: 'united kingdom',
  czechia: 'czech republic', korea: 'south korea', 'republic of korea': 'south korea', turkiye: 'turkey',
  türkiye: 'turkey', uae: 'united arab emirates', holland: 'netherlands', 'the netherlands': 'netherlands',
  'russian federation': 'russia', 'viet nam': 'vietnam', deutschland: 'germany', españa: 'spain', italia: 'italy',
};
const canonicalCountry = (name: string) => {
  const key = name.toLowerCase().trim();
  return COUNTRY_ALIASES[key] ?? key;
};

/**
 * False when the organizer's site sits on a country domain and the office read from it is in another country:
 * rxglobal.co.za printing the Paris head office of its parent is not RX Africa's office. `countryByIso` maps
 * ISO codes to country names (COUNTRIES_BY_ISO). Generic TLDs and unknown codes are not judged.
 */
export function officeFitsSite(officeCountry: string | null | undefined, host: string, countryByIso: Record<string, { name: string }>): boolean {
  if (!officeCountry) return true;
  const tld = host.toLowerCase().split('.').pop() ?? '';
  if (tld.length !== 2 || GENERIC_CCTLDS.has(tld)) return true;
  const iso = tld === 'uk' ? 'GB' : tld.toUpperCase();
  const country = countryByIso[iso]?.name;
  if (!country) return true;
  return canonicalCountry(country) === canonicalCountry(officeCountry);
}

/* -------------------------------------------------------------------------- */
/* Logos                                                                       */
/* -------------------------------------------------------------------------- */

/** Logo images the site publishes for itself, best first. */
export function extractLogoCandidates(html: string, baseUrl: string): string[] {
  const candidates: string[] = [];
  const push = (raw: string | null | undefined) => {
    if (!raw) return;
    try {
      const url = new URL(decodeHtml(raw.trim()), baseUrl);
      if (/^https?:$/.test(url.protocol) && !candidates.includes(url.toString())) candidates.push(url.toString());
    } catch {
      /* ignore */
    }
  };
  const host = hostOf(baseUrl);
  for (const org of extractLdOrganizations(html)) {
    const orgHost = hostOf(org.url);
    if (!orgHost || !host || registrableDomain(orgHost) === registrableDomain(host)) push(org.logo);
  }
  // <img> in the header with "logo" in its class, id, alt or file name.
  const header = html.match(/<header\b[\s\S]*?<\/header>/i)?.[0] ?? html.slice(0, 60_000);
  for (const match of Array.from(header.matchAll(/<img\b[^>]*>/gi))) {
    const tag = match[0];
    if (!/logo/i.test(tag)) continue;
    push(tag.match(/\b(?:data-src|src)=["']([^"']+)["']/i)?.[1]);
  }
  // A logo link wrapping an image ("<a class="logo"><img src=…>").
  for (const match of Array.from(header.matchAll(/<(?:a|div|span)\b[^>]*(?:class|id)=["'][^"']*logo[^"']*["'][^>]*>\s*(?:<[^>]+>\s*)*?<img\b[^>]*\bsrc=["']([^"']+)["']/gi))) push(match[1]);
  const ogImage = metaContent(html, 'og:image');
  if (ogImage && /logo/i.test(ogImage)) push(ogImage);
  const usable = candidates.filter((url) => !/sprite|placeholder|loading|spinner|blank\.|pixel|1x1|data:|favicon|apple-touch|\/icons?[-_.]/i.test(url));
  // Light versions disappear on the white logo tile; use them only if nothing else is published — never at all.
  return usable.filter((url) => !isLightVariantUrl(url));
}

/** "logo-white.svg", "logo_blanc.png", "logo-negative.svg" … */
export function isLightVariantUrl(url: string): boolean {
  const file = url.split(/[?#]/)[0].split('/').pop() ?? '';
  return /(white|blanc|blanco|bianco|weiss|wei(ß|ss)|branco|negati|revers|invert|inverse|light|-wht|_wht|-w\.|_w\.)/i.test(file);
}

/** True for an SVG whose every colour is white or near-white: invisible on the white logo tile. */
export function isAllWhiteSvg(text: string): boolean {
  const colours = Array.from(text.matchAll(/(?:fill|stroke|stop-color|color)\s*[:=]\s*["']?\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)/gi))
    .map((match) => match[1].toLowerCase())
    .filter((colour) => colour !== 'none' && colour !== 'transparent' && colour !== 'currentcolor' && !colour.startsWith('url'));
  if (!colours.length) return false; // default fill is black
  const light = (colour: string) => {
    if (colour === 'white') return true;
    const hex = colour.match(/^#([0-9a-f]{3}|[0-9a-f]{6})/)?.[1];
    if (hex) {
      const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
      return [0, 2, 4].every((i) => parseInt(full.slice(i, i + 2), 16) >= 235);
    }
    const rgb = colour.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    return !!rgb && [rgb[1], rgb[2], rgb[3]].every((v) => Number(v) >= 235);
  };
  return colours.every(light);
}

/**
 * True when downloaded logo bytes are safe to serve from our own origin. SVG is a document that can run
 * script when opened directly, so any SVG with script, event handlers, external references or embedded
 * HTML is rejected rather than "cleaned".
 */
export function isSafeLogo(contentType: string, bytes: Uint8Array): { ok: boolean; ext: string | null; reason: string } {
  const type = contentType.toLowerCase().split(';')[0].trim();
  if (bytes.length < 100) return { ok: false, ext: null, reason: 'too small' };
  if (bytes.length > 600_000) return { ok: false, ext: null, reason: 'too large' };
  const head = Array.from(bytes.slice(0, 12));
  const ascii = String.fromCharCode(...head);
  if (head[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return { ok: true, ext: 'png', reason: 'png' };
  if (head[0] === 0xff && head[1] === 0xd8) return { ok: true, ext: 'jpg', reason: 'jpeg' };
  if (ascii.startsWith('GIF8')) return { ok: true, ext: 'gif', reason: 'gif' };
  if (ascii.startsWith('RIFF') && String.fromCharCode(...Array.from(bytes.slice(8, 12))) === 'WEBP') return { ok: true, ext: 'webp', reason: 'webp' };
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 600_000));
  if (type.includes('svg') || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg\b/i.test(text)) {
    if (/<script|\bon[a-z]+\s*=|javascript:|<foreignObject|<iframe|<embed|<object|xlink:href=["'](?!#)|\bhref=["'](?!#)|@import|<!ENTITY/i.test(text)) {
      return { ok: false, ext: null, reason: 'svg with active or external content' };
    }
    if (isAllWhiteSvg(text)) return { ok: false, ext: null, reason: 'white svg, invisible on the logo tile' };
    return { ok: true, ext: 'svg', reason: 'svg' };
  }
  return { ok: false, ext: null, reason: `not an image (${type || 'unknown type'})` };
}

/* -------------------------------------------------------------------------- */
/* Registry ids and status                                                     */
/* -------------------------------------------------------------------------- */

/** Pages whose numbers and mailboxes belong to a department, not the company's front desk. */
export function isDepartmentPage(url: string): boolean {
  try {
    return /investor|shareholder|press|media-cent|newsroom|news\/|career|jobs|vacanc|recruit|whistleblow|dpo|gdpr|privacy|cookie/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export function organizerId(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'organizer';
}

export const DETAIL_FIELDS = ['logo', 'office', 'phone', 'email', 'website', 'linkedin'] as const;

export type EnrichmentStatus = 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE' | 'FAILED';

/** COMPLETE: every displayed detail verified. PARTIAL: an official site and at least one more detail. */
export function statusFor(entry: Partial<Record<(typeof DETAIL_FIELDS)[number], unknown>> | null, networkFailed: boolean): EnrichmentStatus {
  if (!entry || !entry.website) return networkFailed ? 'FAILED' : 'UNAVAILABLE';
  return DETAIL_FIELDS.every((field) => entry[field]) ? 'COMPLETE' : 'PARTIAL';
}
