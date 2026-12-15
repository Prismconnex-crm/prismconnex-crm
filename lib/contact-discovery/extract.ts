/**
 * Pure extraction rules for free contact discovery: which emails a page
 * publishes, whether an address is a shared inbox, and which named person an
 * address is printed next to. No network, no database — unit-tested directly.
 *
 * The one rule that matters most: an email is only ever taken verbatim from a
 * page. A name is attached to it only when the address itself carries that
 * name (first.last@, flast@, lastf@, first@ …) AND the name is printed in the
 * same block as the address. Nothing here constructs or guesses an address.
 */

export type HarvestedEmail = {
  email: string;
  /** On the company's own domain (site root, or a domain the directory gives for it). */
  ownDomain: boolean;
  kind: "personal" | "shared";
  /** Text around the address on the page — the evidence shown in reports. */
  context: string | null;
  fullName: string | null;
  jobTitle: string | null;
  phone: string | null;
};

export type JsonLdPerson = {
  fullName: string;
  jobTitle: string | null;
  email: string | null;
  linkedin: string | null;
  /** Organisation named in worksFor/affiliation, if any. */
  organisation: string | null;
};

export type LinkedInLink = { url: string; nearbyName: string | null; context: string };

const SHARED_EXACT =
  /^(info|hello|hi|hey|contact|contacts|sales|support|help|admin|office|enquir\w*|inquir\w*|marketing|press|media|pr|privacy|dpo|gdpr|data|dataprotection|legal|hr|jobs|careers|recruit\w*|talent|billing|accounts?|finance|invoices?|team|service|customer\w*|cs|orders?|webmaster|noreply|no-reply|donotreply|feedback|partners?|partnerships?|reseller|education|edu|schools?|events?|general|mail|post|abuse|security|technical|tech|ask|uk|eu|emea|us|global|international|export|kontakt|bonjour|contato|business|bd|news|newsletter|social|community|compliance|ethics|investors?|ir|communications?|comms|reception|booking|bookings|training|academy|learning|shop|store|it|operations|ops|procurement|purchasing|quality|returns?|warranty|repairs?|rma|helpdesk|desk|editor|editorial|content|demo|trials?|renewals?|logistics|accessibility|dmca|notices?|shipping|credit|ticket|tickets|grievance\w*|ventes|vente|verkoop|vertrieb|anfrage|commercial|direction|secretariat|administration|enquiry|query|queries|request|requests|service-?desk|careers|vacatures|hrm|tender|tenders|rfq|quotes?|quotation|export|import|marine|projects?|engineering|exhibitions?|expo|dubai|uae|ksa|abudhabi|middleeast|me|india|asia|africa|europe|americas?|cn|jp|de|fr|nl|be|es|it)([._+-].*|\d*)$/i;
const SHARED_PREFIX =
  /^(info|hello|contact|sales|support|admin|office|enquir|inquir|marketing|press|media|privacy|legal|careers|recruit|billing|accounts|finance|service|customer|orders|webmaster|noreply|feedback|partner|reseller|education|schools|events|general|security|technical|kontakt|business|news|community|compliance|communication|reception|booking|training|academy|learning|operations|procurement|purchasing|quality|returns|warranty|repairs|helpdesk|editorial|content|teachers|parents|students|membership|supporter|donation|fundrais|safeguarding|complaint|webinar|demo|licen|renewal|logistics|accessibility|dataprotection|gdpr|team|help|global|international|export|social|grievance|shipping|notices|ticket|credit|tender|quotation|projects|engineering|exhibition)/;
const JUNK_EMAIL =
  /\.(png|jpe?g|gif|svg|webp|css|js|pdf)$|example\.|sentry|wixpress|domain\.(com|tld)|yourname|youremail|your\.?email|email\.com|^name@|^user@|firstname|lastname|john\.?doe|jane\.?doe|@2x|u00|^test@|xxx|@sentry|@mysite|@company\.com|@yourcompany/i;

/** Root domain (handles co.uk-style suffixes). */
export function rootOf(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  const sld2 =
    parts.length > 2 &&
    /^(co|com|org|ac|gov|net|ne|or|edu)$/.test(parts[parts.length - 2]) &&
    parts[parts.length - 1].length === 2;
  return parts.slice(sld2 ? -3 : -2).join(".");
}

export function isSharedInbox(local: string): boolean {
  const l = local.toLowerCase();
  if (SHARED_EXACT.test(l)) return true;
  const word = l.match(/^[a-z]+/)?.[0] ?? "";
  return word.length >= 4 && SHARED_PREFIX.test(word);
}

export const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function decodeCloudflare(hex: string): string {
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

/** Undo common obfuscation (Cloudflare email protection, [at]/[dot], entities). */
export function normaliseHtml(html: string): string {
  return html
    .replace(/<a[^>]*data-cfemail="([0-9a-f]+)"[^>]*>[\s\S]*?<\/a>/gi, (_, h) => ` ${decodeCloudflare(h)} `)
    .replace(/data-cfemail="([0-9a-f]+)"/gi, (_, h) => `> ${decodeCloudflare(h)} <`)
    .replace(/\[email(&#160;|&nbsp;|\s)protected\]/gi, " ")
    .replace(/&#64;|&#x40;|\s?\[at\]\s?|\s?\(at\)\s?/gi, "@")
    .replace(/&#46;|\s?\[dot\]\s?|\s?\(dot\)\s?/gi, ".");
}

/** Visible text with block boundaries kept as " | ". */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<!--[\s\S]*?-->/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/td|\/tr|\/dd|\/dt|\/section|\/article)[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;|&#8217;|&apos;/g, "'")
    .replace(/&#8211;|&ndash;|&#8212;|&mdash;/g, "-")
    .replace(/&quot;/g, '"')
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/(\s\|\s)+/g, " | ");
}

const PARTICLE = /^(de|van|von|der|den|da|di|du|le|la|ter|ten|bin|al|el|del|dos|das|mc|mac)$/i;
const NOT_A_NAME =
  /^(CEO|CTO|CFO|COO|CMO|Founder|Co-?founder|Owner|President|Chair\w*|Director|Head|Manager|Lead|Officer|Executive|Specialist|Co-?ordinator|Consultant|Representative|Advisor|Adviser|Engineer|Partner|Principal|VP|Account|Accounts|Sales|Marketing|Business|Development|Teamleader|Team|Leader|Administrator|Developer|Designer|Product|Support|Secretary|Trustee|Associate|Analyst|Commerce|E-Commerce|Customer|Service|Services|Senior|Junior|Regional|Global|International|National|Country|Area|Key|Technical|General|Operations|Education|Learning|Contact|Contacts|Email|E-mail|Phone|Tel|Mobile|Office|Offices|The|Our|Worldwide|Europe|EMEA|UK|USA|America|Asia|Africa|Middle|East|Germany|France|Benelux|Ireland|Netherlands|Belgium|Dubai|Abu|Dhabi|UAE|Saudi|Arabia|Court|Road|Street|Avenue|Building|Floor|Suite|Tower|Ltd|Limited|Inc|LLC|FZE|FZCO|FZ|Group|Media|Press|Partnerships?|Hello|Get|For|And|Or|Of|In|At|To|Us|We|Call|Write|Send|Visit|Click|Here|Read|More|Learn|Home|About|News|Privacy|Policy|Terms|Cookies?|Copyright|Rights|Reserved|Department|Division|Unit|Region|Manager’s|Questions|Enquiries|Inquiries|Information|Info|Address|Headquarters|HQ|Branch|Main|Fax|Website|Web|Follow|Join|Meet|Data|Protection|Controller|Processor|Legal|Notice|Imprint|Impressum|Registered|Company|Number|VAT)$/i;

const PHONE_RE = /(?:\+|00)?\d[\d\s().\/-]{7,18}\d/g;
export const TITLE_RE =
  /\b(CEO|CTO|CFO|COO|CMO|CRO|CPO|Founder|Co-?founder|Owner|President|Chair(man|woman|person)?|Director|Head|Manager|Lead|Officer|Executive|Specialist|Coordinator|Co-?ordinator|Consultant|Representative|Advisor|Adviser|Engineer|Partner|Principal|VP|Vice[- ]President|Account|Sales|Marketing|Business Development|Teamleader|Team Leader|Administrator|Developer|Designer|Product|Support|Secretary|Trustee|Associate|Analyst|Ambassador|Gérant|Directeur|Directrice|Responsable|Geschäftsführer|Leiter|Leiterin|Managing|General Manager|Supervisor|Controller)\b/i;

const isCapToken = (w: string) => /^[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ'’-]+$/.test(w) && !NOT_A_NAME.test(w);

/**
 * Whether the address is consistent with the name: first.last, f.last, flast,
 * lastf, last.f, first, firstl, first_last … This checks an address that was
 * found against a name that was found — it never produces an address.
 */
export function emailMatchesName(email: string, fullName: string): boolean {
  const local = fold(email.split("@")[0]).replace(/[^a-z]/g, "");
  const parts = fold(fullName)
    .replace(/^(dr|prof|mr|mrs|ms|eng)\.?\s+/, "")
    .split(/[\s'’-]+/)
    .map((p) => p.replace(/[^a-z]/g, ""))
    .filter((p) => p.length > 0 && !PARTICLE.test(p));
  if (parts.length === 0 || local.length < 2) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (parts.length === 1) return local === first;
  if (local === first) return first.length >= 3;
  const lastHit = last.length >= 2 && local.includes(last);
  if (!lastHit) return local === first + last[0] || local === first;
  // the surname is in the address; the first name must be reflected too
  // (initial at either end, or the full first name)
  return local.includes(first) || local.startsWith(first[0]) || local.endsWith(first[0]);
}

type Tok = { w: string; idx: number; len: number };

/** The named person printed in the same block as `email`, if the address carries their name. */
export function personNextTo(email: string, text: string): Pick<HarvestedEmail, "context" | "fullName" | "jobTitle" | "phone"> {
  const lower = text.toLowerCase();
  const i = lower.indexOf(email);
  if (i < 0) return { context: null, fullName: null, jobTitle: null, phone: null };
  const before = text.slice(Math.max(0, i - 240), i);
  const after = text.slice(i + email.length, i + email.length + 80);
  const context = (before + email + after).replace(/\s+/g, " ").trim();
  // Only the block after the previous email — never borrow the previous person's name.
  const prev = Array.from(before.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)).pop();
  const block = prev ? before.slice((prev.index ?? 0) + prev[0].length) : before;
  const toks: Tok[] = Array.from(block.matchAll(/[^\s|]+|\|/g)).map((m) => ({
    w: m[0].replace(/[,:;()]+$/, "").replace(/^[(]+/, ""),
    idx: m.index ?? 0,
    len: m[0].length,
  }));
  let best: { name: string; end: number; n: number; endPos: number } | null = null;
  for (let s = 0; s < toks.length; s++) {
    if (!isCapToken(toks[s].w)) continue;
    for (let e = s + 1; e < Math.min(toks.length, s + 5); e++) {
      const w = toks[e].w;
      if (!(isCapToken(w) || PARTICLE.test(w))) break;
      if (!isCapToken(w)) continue;
      const name = toks.slice(s, e + 1).map((t) => t.w).join(" ");
      if (!emailMatchesName(email, name)) continue;
      if (!best || toks[e].idx > best.end || (toks[e].idx === best.end && e - s > best.n))
        best = { name, end: toks[e].idx, n: e - s, endPos: toks[e].idx + toks[e].len };
    }
  }
  if (!best) return { context, fullName: null, jobTitle: null, phone: null };
  const seg = block.slice(best.endPos);
  const phoneMatch = seg.match(PHONE_RE) ?? after.match(PHONE_RE);
  const titleText = seg
    .split(PHONE_RE)[0]
    .replace(/\b(tel|phone|mobile|mob|email|e-mail|direct|call|fax)\b\s*[:.]?/gi, " ")
    .replace(/(^|\s)[MTEFmtef]\s*[:.](?=\s|$)/g, " ")
    .replace(/[|:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–,\s]+|[-–,\s]+$/g, "");
  const jobTitle = titleText && titleText.length <= 80 && TITLE_RE.test(titleText) ? titleText : null;
  return { context, fullName: best.name, jobTitle, phone: phoneMatch ? phoneMatch[0].trim() : null };
}

/** Every email a page publishes, classified, with any named person next to it. */
export function harvestEmails(html: string, ownRoots: string[]): HarvestedEmail[] {
  const norm = normaliseHtml(html);
  const text = htmlToText(norm);
  const found = new Set<string>();
  for (const m of Array.from(norm.matchAll(/mailto:([^"'?>\s]+)/gi))) {
    try {
      found.add(decodeURIComponent(m[1]).toLowerCase().trim());
    } catch {
      /* malformed mailto */
    }
  }
  for (const m of Array.from(text.matchAll(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi))) found.add(m[0].toLowerCase());
  const out: HarvestedEmail[] = [];
  for (const raw of Array.from(found)) {
    const email = raw.replace(/^[^a-z0-9]+|[.,;:)]+$/g, "");
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) || JUNK_EMAIL.test(email)) continue;
    const dom = email.split("@")[1];
    const ownDomain = ownRoots.some((r) => dom === r || dom.endsWith("." + r));
    const kind = isSharedInbox(email.split("@")[0]) ? "shared" : "personal";
    const person = kind === "personal" ? personNextTo(email, text) : { context: personNextTo(email, text).context, fullName: null, jobTitle: null, phone: null };
    out.push({ email, ownDomain, kind, ...person });
  }
  return out;
}

/** schema.org Person nodes (article authors excluded — they are often agencies). */
export function jsonLdPeople(html: string): JsonLdPerson[] {
  const people: JsonLdPerson[] = [];
  for (const m of Array.from(html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi))) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const walk = (o: unknown, parentKey?: string) => {
      if (!o || typeof o !== "object") return;
      if (Array.isArray(o)) return o.forEach((x) => walk(x, parentKey));
      const rec = o as Record<string, unknown>;
      const type = rec["@type"];
      const isPerson = type === "Person" || (Array.isArray(type) && type.includes("Person"));
      if (isPerson && typeof rec.name === "string" && /\s/.test(rec.name.trim()) && parentKey !== "author" && parentKey !== "creator") {
        const org = (rec.worksFor ?? rec.affiliation) as Record<string, unknown> | undefined;
        const sameAs = ([] as unknown[]).concat(rec.sameAs ?? []).filter((u): u is string => typeof u === "string");
        people.push({
          fullName: rec.name.trim(),
          jobTitle: typeof rec.jobTitle === "string" ? rec.jobTitle.trim() : null,
          email: typeof rec.email === "string" ? rec.email.replace(/^mailto:/, "").trim().toLowerCase() : null,
          linkedin: sameAs.find((u) => /linkedin\.com\/in\//i.test(u)) ?? null,
          organisation: org && typeof org === "object" && typeof org.name === "string" ? org.name : null,
        });
      }
      for (const [k, v] of Object.entries(rec)) walk(v, k);
    };
    walk(data);
  }
  return people;
}

/** linkedin.com/in/ profile links a company publishes on its own pages. */
export function linkedInLinks(html: string): LinkedInLink[] {
  const norm = normaliseHtml(html);
  const out: LinkedInLink[] = [];
  const seen = new Set<string>();
  for (const m of Array.from(norm.matchAll(/<a\b[^>]*href\s*=\s*["'](https?:\/\/[a-z]{0,3}\.?linkedin\.com\/in\/[^"'?#]+)[^"']*["']/gi))) {
    const url = m[1].replace(/^http:/, "https:").replace(/\/$/, "");
    if (seen.has(url)) continue;
    seen.add(url);
    const ctx = htmlToText(norm.slice(Math.max(0, (m.index ?? 0) - 1500), m.index)).slice(-200);
    const names = Array.from(ctx.matchAll(/([A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ'’-]+(?:\s[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ'’-]+){1,3})/g))
      .map((x) => x[1])
      .filter((n) => n.split(" ").every((w: string) => !NOT_A_NAME.test(w)));
    out.push({ url, nearbyName: names.length ? names[names.length - 1] : null, context: ctx.trim() });
  }
  return out;
}

/** A LinkedIn profile URL plausibly belongs to `fullName` (both name parts in the slug). */
export function linkedInSlugMatches(url: string, fullName: string): boolean {
  const slug = fold(decodeURIComponent(url.split("/in/")[1] ?? "")).replace(/[^a-z]/g, "");
  const parts = fold(fullName).split(/\s+/).map((p) => p.replace(/[^a-z]/g, "")).filter((p) => p.length > 1 && !PARTICLE.test(p));
  if (parts.length < 2) return false;
  return slug.includes(parts[0]) && slug.includes(parts[parts.length - 1]);
}

/** Companies House "SURNAME, Forenames" → "Forenames Surname". */
export function officerDisplayName(registerName: string): string {
  const [last, rest] = registerName.split(",");
  if (!rest) return registerName.trim();
  const surname = last.trim().toLowerCase().replace(/(^|[\s'-])[a-zà-öø-ÿ\u0100-\u024f]/g, (m) => m.toUpperCase());
  return `${rest.trim()} ${surname}`;
}

/** Name key used for duplicate checks: first + last token, accents folded. */
export function personNameKey(fullName: string | null | undefined): string {
  const t = fold(fullName ?? "")
    .replace(/^(dr|prof|mr|mrs|ms|eng)\.?\s+/, "")
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  return t.length ? `${t[0]} ${t[t.length - 1]}` : "";
}
