/**
 * Contact extraction from a company's own public web pages. Pure: HTML in,
 * people / emails / phones out, so tests/integration/website-discovery.test.ts
 * runs on fixtures.
 *
 * Rules that matter:
 * - Emails are only ever READ from the page (mailto links, visible text,
 *   schema.org data, and the "name [at] domain [dot] com" form a site writes
 *   for humans). Nothing is guessed or built from a name. Addresses hidden by
 *   an email-protection script (Cloudflare's data-cfemail) are deliberately
 *   left alone and only counted.
 * - Only addresses on the company's own domain are kept, which keeps another
 *   company's (or a web agency's) contacts out.
 * - A personal email is tied to a name only when the name sits next to it on
 *   the page AND agrees with the address (jane.doe@ / jdoe@ / jane@ for Jane
 *   Doe). Otherwise it is reported as an unattributed personal email — never
 *   given an invented name.
 * - Role mailboxes (info@, sales@, …) are company emails, not people.
 */

export type EmailType = "personal" | "generic";

export type FoundEmail = { email: string; type: EmailType; sourceUrl: string };
export type FoundPhone = { phone: string; sourceUrl: string };

export type FoundPerson = {
  fullName: string;
  jobTitle: string | null;
  email: string | null;
  linkedInUrl: string | null;
  sourceUrl: string;
  /** How the person was found: structured data, an email with a matching name, or a team-page card. */
  evidence: "schema" | "email+name" | "team-card";
};

export type PageExtraction = {
  people: FoundPerson[];
  genericEmails: FoundEmail[];
  /** Personal-looking addresses with no name that agrees with them nearby. */
  unattributedEmails: FoundEmail[];
  phones: FoundPhone[];
  /** Addresses hidden by an email-protection script; not decoded. */
  protectedEmails: number;
  /** Addresses on other domains (agencies, personal webmail); ignored. */
  offDomainEmails: number;
};

// ---------------------------------------------------------------------------
// HTML → text with markers

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return ENTITIES[lower] ?? whole;
  });
}

const attr = (tag: string, name: string) =>
  tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find((v) => v !== undefined) ?? null;

/**
 * Visible text, one block element per line. Links that matter become inline
 * markers so their target stays next to the text around them:
 * ⟦MAIL:addr⟧, ⟦LI:url⟧ (LinkedIn profile), ⟦TEL:number⟧.
 */
export function htmlToLines(html: string): string[] {
  let body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<head\b[\s\S]*?<\/head>/i, " ");
  body = body.replace(/<a\b([^>]*)>/gi, (tag) => {
    const href = decodeEntities(attr(tag, "href") ?? "").trim();
    if (/^mailto:/i.test(href)) {
      const address = decodeURIComponent(href.slice(7).split("?")[0]).trim();
      return ` ⟦MAIL:${address}⟧ `;
    }
    if (/linkedin\.com\/in\//i.test(href)) return ` ⟦LI:${href}⟧ `;
    if (/^tel:/i.test(href)) return ` ⟦TEL:${href.slice(4).trim()}⟧ `;
    return " ";
  });
  body = body
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|section|article|header|footer|figure|figcaption|dt|dd|address|blockquote|span class="[^"]*(?:name|title|role|position)[^"]*")\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(body)
    .split(/\n/)
    .map((line) => line.replace(/[ \t ​]+/g, " ").trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Emails

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** "jane [at] acme [dot] com" — written for humans on the page, not a guess. */
const OBFUSCATED = /([A-Za-z0-9._%+-]+)\s*[[({]\s*at\s*[\])}]\s*([A-Za-z0-9-]+(?:\s*(?:[[({]\s*dot\s*[\])}]|\.)\s*[A-Za-z0-9-]+)+)/gi;
const NOT_AN_EMAIL_TLD = /\.(png|jpe?g|gif|svg|webp|avif|css|js|ico|woff2?)$/i;

const ROLE_MAILBOXES = new Set(
  (
    "info information sales contact contacts contactus hello hi hey admin administrator support help helpdesk office enquiries enquiry " +
    "inquiries inquiry marketing press media pr hr careers career jobs job recruitment recruiting talent accounts accounting billing " +
    "finance invoices invoice orders order service services customerservice customercare care team noreply no-reply donotreply " +
    "webmaster web privacy gdpr dpo dataprotection legal compliance events event partners partner partnerships education schools school " +
    "bookings booking reception mail general customer customers newsletter feedback tech it security abuse postmaster studio shop " +
    "store uk us eu europe international export global hq headoffice main team-uk welcome learning training demo demos trial trials " +
    "quote quotes quotation tenders tender procurement purchasing returns warranty repairs operations ops logistics shipping " +
    "commercial business bd hallo kontakt verkauf vertrieb buero bureau ventas comercial vendite contatti"
  ).split(" ")
);

export function emailType(email: string): EmailType {
  const local = email.split("@")[0].toLowerCase();
  if (ROLE_MAILBOXES.has(local)) return "generic";
  const tokens = local.split(/[._+-]/).filter(Boolean);
  if (tokens.length && ROLE_MAILBOXES.has(tokens[0])) return "generic";
  // table.europe@, sales.uk@ — a product or region mailbox, not a person.
  if (tokens.length > 1 && tokens.some((token) => ROLE_MAILBOXES.has(token))) return "generic";
  return "personal";
}

/** The email's domain is the company's domain or one of its subdomains. */
export function emailOnDomain(email: string, domains: string[]): boolean {
  const host = email.split("@")[1]?.toLowerCase() ?? "";
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function emailsInLine(line: string): string[] {
  const found = new Set<string>();
  for (const match of Array.from(line.matchAll(/⟦MAIL:([^⟧]+)⟧/g))) found.add(match[1]);
  const plain = line.replace(/⟦[A-Z]+:[^⟧]*⟧/g, " ");
  for (const match of Array.from(plain.matchAll(EMAIL))) found.add(match[0]);
  for (const match of Array.from(plain.matchAll(OBFUSCATED))) {
    found.add(`${match[1]}@${match[2].replace(/\s*(?:[[({]\s*dot\s*[\])}]|\.)\s*/gi, ".")}`);
  }
  return Array.from(found)
    .map((email) => email.trim().replace(/^[.]+|[.]+$/g, "").toLowerCase())
    .filter((email) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) && !NOT_AN_EMAIL_TLD.test(email));
}

// ---------------------------------------------------------------------------
// Names and titles

const TITLE_WORDS =
  /\b(ceo|cto|cfo|coo|cmo|cio|cso|cro|chief|founder|co-founder|cofounder|owner|director|manager|head|lead|leader|officer|president|vp|chair(?:man|woman|person)?|partner|principal|executive|coordinator|co-ordinator|consultant|specialist|engineer|developer|designer|administrator|advisor|adviser|associate|representative|account|sales|marketing|business development|operations|managing|teacher|trainer|evangelist|strategist|analyst|architect|technician|assistant|customer success|onboarding|geschäftsführer|geschaftsfuhrer|leiter|leiterin|inhaber|gérant|directeur|directrice|responsable|direttore|director general|gerente)s?\b/i;

const NOT_NAME_WORDS = new Set(
  (
    "contact us our team about read more get in touch united kingdom states america privacy policy cookie cookies home news " +
    "services service solutions solution support head office sales marketing meet the company group limited ltd plc inc gmbh llc " +
    "terms conditions copyright all rights reserved follow find learn view see why how what who where when book demo request free " +
    "trial sign log login register account shop cart search menu close open careers jobs blog events event education schools school " +
    "london england scotland wales ireland europe customer customers partner partners product products platform software hardware " +
    "phone email tel fax mobile address street road lane avenue park house building floor suite unit the and for with of to by " +
    "director manager executive officer chief founder president leadership board management technology technologies digital " +
    "learning classroom teacher teachers student students primary secondary university college academy trust case study studies " +
    "center centre knowledge architecture strategy planning pricing overview faq faqs browse amazon " +
    "end user computing builder contract tools cloud data analytics reports report insights portal suite app apps hub studio lab labs " +
    "monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december"
  ).split(" ")
);

const NAME_PARTICLES = new Set(["van", "von", "de", "der", "den", "da", "di", "la", "le", "du", "del", "dos", "bin", "al"]);
const NAME_TOKEN = /^[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+(?:['’-]?[A-ZÀ-ÖØ-Þ]?[a-zà-öø-ÿ]+)*$|^[A-ZÀ-ÖØ-Þ]['’][A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+$|^[A-ZÀ-ÖØ-Þ]\.$/;

export const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** "Jane Doe", "Jean-Luc de la Cruz" — two to four name words, no title or site words. */
export function looksLikeName(text: string): boolean {
  const words = text.replace(/[,;]+$/, "").trim().split(/\s+/);
  if (words.length < 2 || words.length > 5 || text.length > 50) return false;
  let real = 0;
  for (const word of words) {
    if (NAME_PARTICLES.has(word)) continue;
    if (!NAME_TOKEN.test(word)) return false;
    if (NOT_NAME_WORDS.has(fold(word))) return false;
    real += 1;
  }
  return real >= 2 && !TITLE_WORDS.test(text);
}

/**
 * A job title: short (≤ 8 words), starts with a capital or digit-free acronym,
 * not a sentence. Marketing copy such as "all your leads" or "Turn website
 * visitors into leads 24/7…" also contains title words, hence the shape checks.
 */
export function looksLikeTitle(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length <= 80 &&
    trimmed.split(/\s+/).length <= 8 &&
    !/^[a-zà-öø-ÿ]/.test(trimmed) &&
    !/\.$/.test(trimmed.replace(/\b(?:[A-Z]|Ltd|Inc|Co|Jr|Sr)\.$/, "")) &&
    TITLE_WORDS.test(trimmed) &&
    !/[@⟦]/.test(trimmed) &&
    !/https?:/.test(trimmed) &&
    !/[.!?]\s+\S/.test(trimmed)
  );
}

/** "Sales Executive -" → "Sales Executive"; "President Read Bio" → "President". */
export const tidyTitle = (title: string | null) =>
  title?.replace(/\s*\b(read|view|see)\s+(bio|more|profile)\b.*$/i, "").replace(/[\s–—|•·:,;-]+$/, "").trim() || null;

/**
 * Words of shop menus, catalogues and site navigation ("Dining Tables",
 * "Body Jets", "Site Map", "Offene Stellen") that pair up like a name and a
 * title on product pages. A person's name never contains them.
 */
const NON_PERSON_WORDS = new Set(
  (
    "dining table tables chairs seats seat sofa sofas coffee sellers seller specialty shades shade pad cushions cushion outdoor showers " +
    "shower jets rain heads kitchen bathroom accessories collection collections essential advanced ultimate virtual catalog " +
    "catalogue trade pros look books map gift certificates certificate wish list video library thermostatic faucet faucets direct debit " +
    "expert reviews review practices independent order samples homeowner corner right now expeditor chime relay weitere " +
    "informationen offene stellen life sciences verkauf vente flow control dental materials switzerland schweiz suisse outdoor " +
    "lounge furniture lighting tiles quartz cabinets cabinetry vanity vanities website websites"
  ).split(" ")
);

/** Role words that end in "s" in the singular, so they do not make a title plural. */
const S_ENDING_ROLES = new Set(["sales", "operations", "business development", "analytics", "logistics", "communications"]);

/**
 * "Partners", "Project Managers", "Architects & Designers": a menu heading or
 * team group, not one person's title. Only short or "X & Y" titles, so a real
 * plural job title such as "Product Adoption Managers" survives.
 */
function pluralOnlyTitle(title: string): boolean {
  if (title.split(/\s+/).length > 2 && !/\s(&|and|und|et)\s/i.test(title)) return false;
  const roles = Array.from(title.matchAll(new RegExp(TITLE_WORDS.source, "gi"))).map((m) => m[0].toLowerCase());
  return roles.length > 0 && roles.every((role) => role.endsWith("s") && !S_ENDING_ROLES.has(role));
}

const OTHER_COMPANY_SUFFIX = /\b(ltd|limited|inc|llc|plc|gmbh|ag|sa|srl|s\.p\.a|corp|corporation|associates)\b\.?/i;

/**
 * Final check on a found person, also re-applied to saved discovery results
 * (no re-crawl): the name must be a person's, not a product line, menu item or
 * the company itself; the title must be one person's job at this company.
 * Returns the person with a tidied title, or null to drop it.
 */
export function plausiblePerson<T extends FoundPerson>(person: T, companyName: string | null | undefined): T | null {
  const words = person.fullName.trim().split(/\s+/);
  if (words.some((word) => NON_PERSON_WORDS.has(fold(word)))) return null;
  if (words.filter((word) => !NAME_PARTICLES.has(word)).some((word) => word.length < 2) && !person.email) return null; // "L C"; an initial "H." is fine
  const company = fold(companyName ?? "")
    .split(" ")
    .filter((word) => word.length >= 4 && !GENERIC_COMPANY_WORDS.has(word));
  if (words.some((word) => company.includes(fold(word)))) return null;
  let jobTitle = tidyTitle(person.jobTitle);
  if (jobTitle) {
    const badTitle =
      /\d|["″]/.test(jobTitle) ||
      /^(my |create (an )?)?account$/i.test(jobTitle) ||
      /\b(sheets|catalog|catalogue|chairs?|cushions|shades|shower|faucet|collection|website by|kooperation|qualit[eé]|kommunikation|communication)\b/i.test(jobTitle) ||
      pluralOnlyTitle(jobTitle);
    if (badTitle && person.evidence === "team-card") return null; // the title was the only evidence
    if (badTitle) jobTitle = null;
    else if (OTHER_COMPANY_SUFFIX.test(jobTitle) && !company.some((word) => fold(jobTitle!).includes(word))) {
      if (person.evidence === "team-card") return null; // a client's or partner's person
      jobTitle = null;
    }
  }
  return { ...person, jobTitle };
}

/** Roles a company has one (or two) of. The same one under three or more people is a page-template error. */
const SINGULAR_ROLE = /\b(founder|co-founder|cofounder|ceo|cto|cfo|coo|chief|president|chair(?:man|woman|person)?|managing director|owner|head of)\b/i;

const GENERIC_COMPANY_WORDS = new Set(
  (
    "education educational learning technology technologies tech solutions systems services service group international global " +
    "partners partnership limited company corporation software digital media labs studio studios network networks school schools " +
    "europe european united kingdom trading holdings enterprises consulting academy training resources products online the and"
  ).split(" ")
);

const ORGANISATION_WORDS =
  /\b(school|schools|trust|college|academy|academies|university|council|district|federation|hospital|nhs|ltd|limited|inc|llc|plc|gmbh|group|partnership|primary|secondary|high|grammar|institute|foundation|board of education|county)\b/i;

/**
 * "Head of HR, Lakes College West Cumbria" / "Business Manager at Southgate
 * School": the title names another organisation — a customer quote or case
 * study, not the company's own staff.
 */
export function titleNamesOtherOrganisation(title: string, companyName: string | null | undefined): boolean {
  const tail = title.match(/(?:,|\bat\b|@|\s[–—-]\s)\s*(.+)$/i)?.[1];
  if (!tail || !ORGANISATION_WORDS.test(tail)) return false;
  // Only distinctive words of the company's name ("arbor"), not generic ones
  // ("education", "partners") that a customer's name can share.
  const company = fold(companyName ?? "")
    .split(" ")
    .filter((word) => word.length >= 4 && !GENERIC_COMPANY_WORDS.has(word));
  const tailKey = fold(tail);
  return !company.some((word) => tailKey.includes(word));
}

/** Split "Jane Doe – Sales Director" / "Jane Doe, CEO" into name and title. */
function nameAndTitle(line: string): { name: string; title: string | null } | null {
  const clean = line.replace(/⟦[A-Z]+:[^⟧]*⟧/g, " ").replace(/\s+/g, " ").trim();
  if (looksLikeName(clean)) return { name: clean, title: null };
  const parts = clean.split(/\s+[–—|•·:-]\s+|,\s+/);
  if (parts.length >= 2 && looksLikeName(parts[0]) && looksLikeTitle(parts.slice(1).join(", "))) {
    return { name: parts[0], title: parts.slice(1).join(", ").trim() };
  }
  return null;
}

/**
 * The address could belong to this name: jane.doe, janedoe, jdoe, j.doe,
 * doe.jane, jane, doej. Anything else does not attribute the email.
 */
export function emailMatchesName(email: string, name: string): boolean {
  const local = fold(email.split("@")[0]).replace(/ /g, "");
  const words = fold(name).split(" ").filter((w) => !NAME_PARTICLES.has(w) && w.length > 0);
  if (words.length < 2 || !local) return false;
  const first = words[0];
  const last = words[words.length - 1];
  const candidates = new Set([
    first + last,
    last + first,
    first[0] + last,
    first + last[0],
    last + first[0],
    first,
    last,
    words.join(""),
  ]);
  if (first.length >= 3 && candidates.has(local)) return true;
  if (candidates.has(local) && local.length >= 4) return true;
  return (first.length >= 3 && local.startsWith(first) && local.includes(last)) || (local.startsWith(first[0]) && local.endsWith(last) && last.length >= 3);
}

function linkedInIn(line: string): string | null {
  return line.match(/⟦LI:([^⟧]+)⟧/)?.[1] ?? null;
}

/** LinkedIn /in/<slug> plausibly belongs to the name (a name word appears in the slug). */
function linkedInMatchesName(url: string, name: string): boolean {
  const slug = fold(decodeURIComponent(url.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1] ?? "")).replace(/ /g, "");
  return fold(name)
    .split(" ")
    .some((word) => word.length >= 3 && slug.includes(word));
}

// ---------------------------------------------------------------------------
// Phones

const PHONE_LABEL = /\b(tel|telephone|phone|call us|call|t|switchboard|office|fon|telefon|téléphone|tél)\b\.?\s*[:.]?\s*(\+?[\d(][\d\s().-]{6,}\d)/i;

function normalisePhone(raw: string): string | null {
  const trimmed = raw.replace(/[^\d+()\s.-]/g, "").replace(/\s+/g, " ").trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  if (/^(19|20)\d{2}$/.test(digits)) return null;
  return trimmed;
}

// ---------------------------------------------------------------------------
// Structured data

function jsonLdPeople(html: string): Array<{ name: string; jobTitle: string | null; email: string | null; linkedIn: string | null }> {
  const people: Array<{ name: string; jobTitle: string | null; email: string | null; linkedIn: string | null }> = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const type = record["@type"];
    const isPerson = type === "Person" || (Array.isArray(type) && type.includes("Person"));
    if (isPerson && typeof record.name === "string") {
      const sameAs = ([] as unknown[]).concat(record.sameAs ?? [], record.url ?? []).filter((v): v is string => typeof v === "string");
      people.push({
        name: record.name.trim(),
        jobTitle: typeof record.jobTitle === "string" ? record.jobTitle.trim() : null,
        email: typeof record.email === "string" ? record.email.replace(/^mailto:/i, "").trim().toLowerCase() : null,
        linkedIn: sameAs.find((v) => /linkedin\.com\/in\//i.test(v)) ?? null,
      });
    }
    for (const value of Object.values(record)) if (value && typeof value === "object") visit(value);
  };
  for (const match of Array.from(html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi))) {
    try {
      visit(JSON.parse(decodeEntities(match[1].trim())));
    } catch {
      // malformed JSON-LD is common; ignore
    }
  }
  return people;
}

// ---------------------------------------------------------------------------
// Page extraction

export type ExtractOptions = {
  sourceUrl: string;
  /** The company's registrable domain(s); emails elsewhere are ignored. */
  domains: string[];
  /** Team/people/leadership/about pages: also collect named people without an email. */
  teamPage: boolean;
  /** The exhibitor's name, to tell its own staff from quoted customers. */
  companyName?: string | null;
};

export function extractPage(html: string, options: ExtractOptions): PageExtraction {
  const { sourceUrl, domains } = options;
  const out: PageExtraction = { people: [], genericEmails: [], unattributedEmails: [], phones: [], protectedEmails: 0, offDomainEmails: 0 };
  out.protectedEmails = (html.match(/data-cfemail=|\/cdn-cgi\/l\/email-protection/gi) ?? []).length;

  const seenEmails = new Set<string>();
  const peopleByKey = new Map<string, FoundPerson>();
  const addPerson = (person: FoundPerson) => {
    if (person.jobTitle && titleNamesOtherOrganisation(person.jobTitle, options.companyName)) return;
    const key = person.email ?? fold(person.fullName);
    const existing = peopleByKey.get(key) ?? peopleByKey.get(fold(person.fullName));
    if (existing) {
      existing.jobTitle ??= person.jobTitle;
      existing.email ??= person.email;
      existing.linkedInUrl ??= person.linkedInUrl;
      return;
    }
    peopleByKey.set(key, person);
  };

  for (const person of jsonLdPeople(html)) {
    if (!looksLikeName(person.name) && person.name.split(/\s+/).length < 2) continue;
    const email = person.email && emailOnDomain(person.email, domains) ? person.email : null;
    if (email) seenEmails.add(email);
    addPerson({ fullName: person.name, jobTitle: person.jobTitle, email, linkedInUrl: person.linkedIn, sourceUrl, evidence: "schema" });
  }

  const lines = htmlToLines(html);

  // Emails, with a name nearby that agrees with the address.
  lines.forEach((line, index) => {
    for (const email of emailsInLine(line)) {
      if (seenEmails.has(email)) continue;
      seenEmails.add(email);
      if (!emailOnDomain(email, domains)) {
        out.offDomainEmails += 1;
        continue;
      }
      if (emailType(email) === "generic") {
        out.genericEmails.push({ email, type: "generic", sourceUrl });
        continue;
      }
      let attributed: FoundPerson | null = null;
      for (const offset of [0, -1, -2, 1, -3, 2, -4, 3]) {
        const candidate = lines[index + offset];
        if (!candidate) continue;
        const parsed = nameAndTitle(candidate);
        if (!parsed || !emailMatchesName(email, parsed.name)) continue;
        let title = parsed.title;
        for (const near of [index + offset + 1, index + offset - 1, index + offset + 2]) {
          if (title) break;
          const text = lines[near]?.replace(/⟦[A-Z]+:[^⟧]*⟧/g, " ").trim();
          if (text && looksLikeTitle(text) && !looksLikeName(text)) title = text;
        }
        const linkedIn = [candidate, line, lines[index + 1] ?? ""].map(linkedInIn).find((url) => url && linkedInMatchesName(url, parsed.name)) ?? null;
        attributed = { fullName: parsed.name, jobTitle: title, email, linkedInUrl: linkedIn, sourceUrl, evidence: "email+name" };
        break;
      }
      if (attributed) addPerson(attributed);
      else out.unattributedEmails.push({ email, type: "personal", sourceUrl });
    }
  });

  // Team cards: a name with a job title right next to it (no email on the card).
  if (options.teamPage) {
    lines.forEach((line, index) => {
      const parsed = nameAndTitle(line);
      if (!parsed) return;
      let title = parsed.title;
      const plain = (at: number) => lines[at]?.replace(/⟦[A-Z]+:[^⟧]*⟧/g, " ").trim() ?? "";
      if (!title) {
        // Name then title is the usual card. The line above is used only when
        // it cannot be the previous person's title (no name right above it).
        const next = plain(index + 1);
        const previous = plain(index - 1);
        if (next && looksLikeTitle(next) && !looksLikeName(next)) title = next;
        else if (previous && looksLikeTitle(previous) && !looksLikeName(previous) && !nameAndTitle(lines[index - 2] ?? "")) title = previous;
      }
      if (!title) return;
      const linkedIn =
        [line, lines[index + 1] ?? "", lines[index + 2] ?? "", lines[index - 1] ?? ""].map(linkedInIn).find((url) => url && linkedInMatchesName(url, parsed.name)) ??
        null;
      addPerson({ fullName: parsed.name, jobTitle: title, email: null, linkedInUrl: linkedIn, sourceUrl, evidence: "team-card" });
    });
  }

  // Business phone numbers: tel: links and labelled numbers.
  const phones = new Set<string>();
  for (const line of lines) {
    for (const match of Array.from(line.matchAll(/⟦TEL:([^⟧]+)⟧/g))) {
      const phone = normalisePhone(decodeURIComponent(match[1]));
      if (phone) phones.add(phone);
    }
    const labelled = line.replace(/⟦[A-Z]+:[^⟧]*⟧/g, " ").match(PHONE_LABEL);
    if (labelled) {
      const phone = normalisePhone(labelled[2]);
      if (phone) phones.add(phone);
    }
  }
  out.phones = Array.from(phones).map((phone) => ({ phone, sourceUrl }));
  const people = Array.from(peopleByKey.values())
    .map((person) => plausiblePerson(person, options.companyName))
    .filter((person): person is FoundPerson => person !== null);
  const titleCount = new Map<string, number>();
  for (const person of people) if (person.jobTitle) titleCount.set(person.jobTitle, (titleCount.get(person.jobTitle) ?? 0) + 1);
  for (const person of people) {
    if (person.jobTitle && SINGULAR_ROLE.test(person.jobTitle) && (titleCount.get(person.jobTitle) ?? 0) >= 3) person.jobTitle = null;
  }
  out.people = people;
  return out;
}
