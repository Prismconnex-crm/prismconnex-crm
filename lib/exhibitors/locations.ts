/**
 * Office-location rules for the Other Location tab.
 *
 * Pure functions only — no network, no database — so the whole extraction is
 * tested offline (tests/integration/exhibitor-locations.test.ts) and shared by
 * the enrichment script (scripts/enrich-exhibitor-locations.mjs) and the API.
 *
 * The contract is "read, never infer": a location is stored only when the
 * company's own page printed an address, every field holds what the page
 * printed, and a field the page left out stays null. Two sources are read, in
 * order of strength:
 *
 *   1. schema.org PostalAddress markup (JSON-LD), which names each field.
 *   2. Address blocks in the visible text — an <address> element, or lines
 *      around a postcode in a recognised format — split into fields by rules
 *      that only ever cut the printed text up, never add to it.
 *
 * A country is stored only when the text names it, or when the postcode format
 * belongs to exactly one country (a UK postcode, a US "ST 12345" ZIP); the
 * second case is written into the evidence so a reviewer can see it.
 */

/** Events whose exhibitors may be fetched. Every other event shows "pending import". */
/**
 * Version of the extraction rules. Stored on every row ("rules: vN" in
 * evidence). Update policy: a row written by older rules is replaced by a read
 * under newer rules; under the same rules a weaker read never replaces a
 * stronger one; an admin-reviewed row is never replaced.
 */
export const LOCATION_RULES_VERSION = 5;

export const LOCATION_ENRICHMENT_EVENTS: readonly string[] = ["bett-show-london-2027-01-20"];

export function isLocationEnrichmentEvent(eventSlug: string | null | undefined): boolean {
  return !!eventSlug && LOCATION_ENRICHMENT_EVENTS.includes(eventSlug);
}

export const OFFICE_TYPES = [
  "HEADQUARTERS",
  "REGIONAL_OFFICE",
  "BRANCH_OFFICE",
  "SALES_OFFICE",
  "MANUFACTURING",
  "OTHER",
  "UNCLASSIFIED",
] as const;
export type OfficeType = (typeof OFFICE_TYPES)[number];

export const LOCATION_STATUSES = ["VERIFIED", "PARTIALLY_VERIFIED", "NEEDS_REVIEW"] as const;
export type LocationStatus = (typeof LOCATION_STATUSES)[number];

export const JOB_STATUSES = [
  "PENDING",
  "VERIFIED",
  "PARTIALLY_VERIFIED",
  "NEEDS_REVIEW",
  "NOT_FOUND",
  "FAILED",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export type PageKind = "contact" | "locations" | "about" | "legal" | "home" | "other";

export type ExtractedLocation = {
  officeName: string | null;
  officeType: OfficeType;
  region: string | null;
  state: string | null;
  city: string | null;
  country: string | null;
  streetAddress: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  /** How it was read: schema.org markup, an <address> element, a text block, or a government register. */
  method: "jsonld" | "address-tag" | "text" | "registry";
  /** The printed text the fields were cut from. */
  rawText: string;
  /** True when the country came from the postcode format rather than the text. */
  countryFromPostcode: boolean;
  /** Text printed just above the block — used to spot a third party's address (a regulator, a representative). */
  context?: string;
};

/* -------------------------------------------------------------------------- */
/* Small text helpers                                                          */
/* -------------------------------------------------------------------------- */

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  copy: "©",
  pound: "£",
  euro: "€",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
  eacute: "é", egrave: "è", ecirc: "ê", Eacute: "É", aacute: "á", agrave: "à", acirc: "â",
  iacute: "í", oacute: "ó", ocirc: "ô", uacute: "ú", ntilde: "ñ", ccedil: "ç",
  oslash: "ø", Oslash: "Ø", aring: "å", Aring: "Å", aelig: "æ", AElig: "Æ",
};

export function decodeHtml(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole)
    // Zero-width characters page builders leave inside text.
    .replace(/[​-‍⁠﻿]/g, "");
}

function clean(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = decodeHtml(String(value)).replace(/\s+/g, " ").replace(/^[\s,;|·•-]+|[\s,;|·•-]+$/g, "").trim();
  return text ? text : null;
}

/**
 * Visible text as lines: block-level tags become line breaks so an address
 * printed over several lines stays several lines.
 */
export function htmlToLines(html: string): string[] {
  const text = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|li|ul|ol|tr|td|th|h[1-6]|address|section|footer|header|article|aside|span class="[^"]*line[^"]*")\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeHtml(text)
    .split(/\n|\r/)
    .map((line) => line.replace(/[\t ]+/g, " ").trim())
    .filter(Boolean);
}

/* -------------------------------------------------------------------------- */
/* Countries, postcodes, regions                                               */
/* -------------------------------------------------------------------------- */

/** Country names (and the common short forms) → the name stored. */
const COUNTRY_ALIASES: Array<[RegExp, string]> = [
  [/\b(united kingdom|great britain|\bu\.?k\.?\b)\b/i, "United Kingdom"],
  [/\b(england|scotland|wales|northern ireland)\b/i, "United Kingdom"],
  [/\b(united states(?: of america)?|\bu\.?s\.?a\.?\b)\b/i, "United States"],
  [/\bireland\b/i, "Ireland"],
  [/\bnetherlands|holland|nederland\b/i, "Netherlands"],
  [/\bgermany|deutschland\b/i, "Germany"],
  [/\bfrance\b/i, "France"],
  [/\bspain|españa\b/i, "Spain"],
  [/\bportugal\b/i, "Portugal"],
  [/\bitaly|italia\b/i, "Italy"],
  [/\bbelgium|belgi[eë]|belgique\b/i, "Belgium"],
  [/\bluxembourg\b/i, "Luxembourg"],
  [/\bswitzerland|schweiz|suisse\b/i, "Switzerland"],
  [/\baustria|österreich\b/i, "Austria"],
  [/\bdenmark|danmark\b/i, "Denmark"],
  [/\bsweden|sverige\b/i, "Sweden"],
  [/\bnorway|norge\b/i, "Norway"],
  [/\bfinland|suomi\b/i, "Finland"],
  [/\bpoland|polska\b/i, "Poland"],
  [/\bczech republic|czechia\b/i, "Czech Republic"],
  [/\bhungary\b/i, "Hungary"],
  [/\bgreece\b/i, "Greece"],
  [/\bcroatia\b/i, "Croatia"],
  [/\blithuania\b/i, "Lithuania"],
  [/\bestonia\b/i, "Estonia"],
  [/\blatvia\b/i, "Latvia"],
  [/\bukraine\b/i, "Ukraine"],
  [/\bt[uü]rkiye|turkey\b/i, "Türkiye"],
  [/\bisrael\b/i, "Israel"],
  [/\bunited arab emirates|\bu\.?a\.?e\.?\b/i, "United Arab Emirates"],
  [/\bsaudi arabia\b/i, "Saudi Arabia"],
  [/\bqatar\b/i, "Qatar"],
  [/\bindia\b/i, "India"],
  [/\bsingapore\b/i, "Singapore"],
  [/\bhong kong\b/i, "Hong Kong"],
  [/\b(people'?s republic of )?china\b/i, "China"],
  [/\bjapan\b/i, "Japan"],
  [/\b(south )?korea\b/i, "South Korea"],
  [/\btaiwan\b/i, "Taiwan"],
  [/\bmalaysia\b/i, "Malaysia"],
  [/\baustralia\b/i, "Australia"],
  [/\bnew zealand\b/i, "New Zealand"],
  [/\bcanada\b/i, "Canada"],
  [/\bmexico\b/i, "Mexico"],
  [/\bbrazil|brasil\b/i, "Brazil"],
  [/\bsouth africa\b/i, "South Africa"],
  [/\bnigeria\b/i, "Nigeria"],
  [/\bkenya\b/i, "Kenya"],
  [/\begypt\b/i, "Egypt"],
  [/\bkazakhstan\b/i, "Kazakhstan"],
];

/** Country named in one line, if that line is (mostly) just a country. */
export function countryFromLine(line: string): string | null {
  const text = line.trim().replace(/[.,]$/, "");
  if (text.length > 40 || /\d/.test(text)) return null;
  for (const [pattern, name] of COUNTRY_ALIASES) {
    const match = text.match(pattern);
    // The country must be most of the line, so "UK Office" or "Wales Street"
    // does not read as a country line.
    if (match && match[0].length >= text.replace(/[^a-z]/gi, "").length * 0.6) return name;
  }
  return null;
}

/** A country named anywhere in a short address string (trailing segment first). */
export function countryInText(text: string): string | null {
  const parts = text.split(/,|\n/).map((part) => part.trim()).filter(Boolean).reverse();
  for (const part of parts) {
    const country = countryFromLine(part);
    if (country) return country;
  }
  return null;
}

/** Postcode areas that exist; anything else ("AX58 2BL") is not a UK postcode. */
const UK_POSTCODE_AREAS = new Set(
  "AB AL B BA BB BD BH BL BN BR BS BT CA CB CF CH CM CO CR CT CV CW DA DD DE DG DH DL DN DT DY E EC EH EN EX FK FY G GL GU GY HA HD HG HP HR HS HU HX IG IM IP IV JE KA KT KW KY L LA LD LE LL LN LS LU M ME MK ML N NE NG NN NP NR NW OL OX PA PE PH PL PO PR RG RH RM S SA SE SG SK SL SM SN SO SP SR SS ST SW SY TA TD TF TN TQ TR TS TW UB W WA WC WD WF WN WR WS WV YO ZE".split(" ")
);

function ukPostcode(text: string): RegExpMatchArray | null {
  const match = text.toUpperCase().match(UK_POSTCODE);
  return match && UK_POSTCODE_AREAS.has(match[1].replace(/\d.*$/, "")) ? match : null;
}

/** Royal Mail format; the inward letters never use C I K M O V, which keeps "W40 0MM" (a product size) out. */
const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[ABD-HJLNP-UW-Z]{2})\b/;
const US_STATE_ZIP = /\b([A-Z]{2})\s+(\d{5})(?:-\d{4})?\b/;
const US_STATES = new Set(
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(
    " "
  )
);
/** "1234 AB City" (NL), "12345 City" (DE/FR/ES/IT…), "D-12345 City", "1000 City" (BE/DK/CH…). */
const EU_POSTCODE_CITY = /^(?:[A-Z]{1,2}-)?(\d{4}\s?[A-Z]{2}|\d{4,5})\s+([A-ZÀ-Ý][A-Za-zÀ-ÖØ-öø-ÿĀ-žА-я' .-]{1,40})$/;
/** "City 12345" / "City, 12345" — Nordic, Turkish, Greek, Indian layouts. */
const CITY_POSTCODE = /^([A-ZÀ-Ý][A-Za-zÀ-ÖØ-öø-ÿĀ-žА-я' .-]{1,40}?)[,\s]+(\d{3}\s?\d{2,3})$/;

const UK_REGIONS = new Set(
  [
    "bedfordshire", "berkshire", "buckinghamshire", "cambridgeshire", "cheshire", "cornwall", "cumbria",
    "derbyshire", "devon", "dorset", "durham", "county durham", "east sussex", "essex", "gloucestershire",
    "greater london", "greater manchester", "hampshire", "herefordshire", "hertfordshire", "kent",
    "lancashire", "leicestershire", "lincolnshire", "merseyside", "norfolk", "north yorkshire",
    "northamptonshire", "northumberland", "nottinghamshire", "oxfordshire", "rutland", "shropshire",
    "somerset", "south yorkshire", "staffordshire", "suffolk", "surrey", "tyne and wear", "warwickshire",
    "west midlands", "west sussex", "west yorkshire", "wiltshire", "worcestershire", "east yorkshire",
    "middlesex", "england", "scotland", "wales", "northern ireland", "midlothian", "lanarkshire",
    "fife", "aberdeenshire", "glamorgan", "gwent", "county antrim", "county down",
  ]
);

const STREET_HINT =
  /\b(\d+[a-z]?\b|street|road|rd\.?|avenue|ave\.?|lane|ln\.?|drive|dr\.?|way|place|square|court|park|house|building|floor|suite|unit|boulevard|blvd|strasse|straße|str\.|weg|laan|straat|gracht|plein|vej|gatan|gade|via|rue|calle|avenida|caddesi|sokak|mahallesi|estate|tower|plaza)\b/i;

/** Lines that are clearly not part of a postal address. */
const NOT_ADDRESS =
  /(@|https?:|www\.|\btel\b|\bphone\b|\bfax\b|\bemail\b|\bcall\b|switchboard|mobile|whatsapp|copyright|©|all rights reserved|\bvat\b|registered in|company (no|number|reg)|privacy|cookie|\bopen\b.*\d{1,2}[:.]\d{2}|monday|friday|\+\d{2}|\(\d{3}\)|\d{3}[ -]\d{3}[ -]\d{3,4}|\b0\d{2,4}[ -]\d{3,4}[ -]\d{3,4}\b|\b0\d{3,4}[ -]?\d{5,6}\b|\biso \d{4,5}|enquir|please|\bvisit\b|\d\s?(kg|mm|cm)\b|\bweighs?\b|featured|\bproducts?\b|\bprices?\b|buy now|add to (cart|basket)|chamber of commerce|\bkvk\b|\bnr\s*:|trading names?|[£€$]\s?\d|\d{3}\.\d{3}\.\d{4}|[A-Za-z0-9+/]{24,}={0,2})/i;

/** A part that can be a street line: a street word or number, short, not a sentence. */
function isStreetPart(part: string): boolean {
  const words = part.split(/\s+/).filter(Boolean).length;
  if (/^\d{6,}$/.test(part)) return false; // a company number printed beside the address
  if (/:/.test(part) || /^\d+\.\s/.test(part)) return false; // "ARTICLE 1 : …", "2. Who is responsible…"
  // "69960 Mannheim" — a postcode and town, not a street.
  if (/^\d{4,5}\s+\S+$/.test(part) && !/\b(straße|strasse|str\.|weg|street|road|rue|via)\b/i.test(part)) return false;
  return STREET_HINT.test(part) && words <= 9 && !/[.!?]$/.test(part) && !NOT_ADDRESS.test(part);
}

const US_STATE_NAMES = new Set([
  "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida",
  "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine",
  "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska",
  "nevada", "new hampshire", "new jersey", "new mexico", "new york", "north carolina", "north dakota", "ohio",
  "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota", "tennessee", "texas",
  "utah", "vermont", "virginia", "washington", "west virginia", "wisconsin", "wyoming",
]);

/* -------------------------------------------------------------------------- */
/* Office labels and types                                                     */
/* -------------------------------------------------------------------------- */

const LABEL_WORDS =
  /\b(head\s*office|headquarters?|\bhq\b|head-?quarters|registered office|regional office|region office|branch( office)?|sales office|office|offices|factory|manufactur\w*|plant|warehouse|distribution cent(re|er)|studio|campus|subsidiary|representative office|hub|location|our address|address|visit us|find us|where to find us)\b/i;

/** Classifies an office from its printed label. Only explicit wording counts. */
export function officeTypeFromLabel(label: string | null | undefined): OfficeType {
  const text = (label ?? "").toLowerCase();
  if (!text) return "UNCLASSIFIED";
  if (/head\s*office|head-?quarters?|\bhq\b|global head|main office|corporate office/.test(text)) return "HEADQUARTERS";
  if (/regional|region office/.test(text)) return "REGIONAL_OFFICE";
  if (/branch|subsidiary|representative office/.test(text)) return "BRANCH_OFFICE";
  if (/sales office/.test(text)) return "SALES_OFFICE";
  if (/factory|manufactur|plant\b|production/.test(text)) return "MANUFACTURING";
  if (/registered office|warehouse|distribution|studio|campus/.test(text)) return "OTHER";
  return "UNCLASSIFIED";
}

/** A short line that names an office ("US Headquarters", "Denmark (Head Office)"). */
export function isOfficeLabel(line: string): boolean {
  const text = line.trim();
  if (text.length < 2 || text.length > 60) return false;
  if (/\d{3,}/.test(text) || NOT_ADDRESS.test(text)) return false;
  return LABEL_WORDS.test(text);
}

/** Generic labels that say "this is an address" without naming the office. */
function isGenericLabel(label: string): boolean {
  return /^(our )?(address|addresses|contact( us)?|get in touch|find us|visit us|where to find us|location|locations|our offices?|offices?)[:.]?$/i.test(
    label.trim()
  );
}

/* -------------------------------------------------------------------------- */
/* schema.org PostalAddress                                                    */
/* -------------------------------------------------------------------------- */

type Visit = (value: Record<string, unknown>, parent: Record<string, unknown> | null, ancestors: Record<string, unknown>[]) => void;

function walk(node: unknown, ancestors: Record<string, unknown>[], visit: Visit) {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, ancestors, visit);
    return;
  }
  if (!node || typeof node !== "object") return;
  const record = node as Record<string, unknown>;
  visit(record, ancestors[ancestors.length - 1] ?? null, ancestors);
  for (const value of Object.values(record)) walk(value, [...ancestors, record], visit);
}

/**
 * Addresses that belong to something other than the company: an event venue
 * ("join us at re:Invent, Las Vegas"), a job posting, a product offer.
 */
const NOT_COMPANY_OWNER = /event|jobposting|offer|product|review|course|article/i;

function textOf(value: unknown): string | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return clean(record.name ?? record["@value"]);
  }
  return clean(value);
}

function isPostalAddress(record: Record<string, unknown>): boolean {
  const type = record["@type"];
  const types = Array.isArray(type) ? type : [type];
  if (types.some((value) => typeof value === "string" && /postaladdress/i.test(value))) return true;
  return "streetAddress" in record && ("addressLocality" in record || "postalCode" in record);
}

function geoOf(parent: Record<string, unknown> | null): { lat: number | null; lng: number | null } {
  const geo = parent?.geo as Record<string, unknown> | undefined;
  const lat = Number(geo?.latitude);
  const lng = Number(geo?.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    return { lat, lng };
  }
  return { lat: null, lng: null };
}

export function extractJsonLdLocations(html: string): ExtractedLocation[] {
  const out: ExtractedLocation[] = [];
  const blocks = Array.from(html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi));
  for (const block of blocks) {
    let data: unknown;
    try {
      data = JSON.parse(block[1].trim());
    } catch {
      continue;
    }
    walk(data, [], (record, parent, ancestors) => {
      if (!isPostalAddress(record)) return;
      if (ancestors.some((node) => NOT_COMPANY_OWNER.test(String(node["@type"] ?? "")))) return;
      const street = textOf(record.streetAddress);
      // Some sites stuff "London, United Kingdom, W1T 7NF" into addressLocality; the city is the first segment.
      const city = textOf(record.addressLocality)?.split(",")[0]?.trim() || null;
      const postal = textOf(record.postalCode);
      const regionText = textOf(record.addressRegion);
      const countryRaw = textOf(record.addressCountry);
      if (!street && !postal && !city) return;
      const country = countryRaw
        ? (countryFromLine(countryRaw) ?? isoCountry(countryRaw) ?? countryInText(countryRaw) ?? (countryRaw.length > 3 ? countryRaw : null))
        : null;
      // The owner of the address: an Organization/Place/LocalBusiness with a name.
      const ownerName = parent && parent !== record ? textOf(parent.name) : null;
      const ownerType = parent ? String(parent["@type"] ?? "") : "";
      const label = parent && /place|localbusiness|office|department/i.test(ownerType) ? ownerName : null;
      const { lat, lng } = geoOf(parent);
      out.push({
        officeName: label,
        officeType: officeTypeFromLabel(label),
        region: null,
        state: regionText,
        city,
        country,
        streetAddress: street,
        addressLine2: null,
        postalCode: postal,
        latitude: lat,
        longitude: lng,
        method: "jsonld",
        rawText: [street, city, regionText, postal, countryRaw].filter(Boolean).join(", "),
        countryFromPostcode: false,
      });
    });
  }
  return out;
}

/** ISO 3166 alpha-2 codes schema.org markup commonly carries. */
const ISO: Record<string, string> = {
  GB: "United Kingdom", UK: "United Kingdom", US: "United States", IE: "Ireland", NL: "Netherlands",
  DE: "Germany", FR: "France", ES: "Spain", PT: "Portugal", IT: "Italy", BE: "Belgium", LU: "Luxembourg",
  CH: "Switzerland", AT: "Austria", DK: "Denmark", SE: "Sweden", NO: "Norway", FI: "Finland", PL: "Poland",
  CZ: "Czech Republic", HU: "Hungary", GR: "Greece", HR: "Croatia", LT: "Lithuania", UA: "Ukraine",
  TR: "Türkiye", IL: "Israel", AE: "United Arab Emirates", SA: "Saudi Arabia", IN: "India", SG: "Singapore",
  HK: "Hong Kong", CN: "China", JP: "Japan", KR: "South Korea", TW: "Taiwan", AU: "Australia",
  NZ: "New Zealand", CA: "Canada", MX: "Mexico", BR: "Brazil", ZA: "South Africa", NG: "Nigeria", KZ: "Kazakhstan",
  EG: "Egypt", QA: "Qatar", KW: "Kuwait", BH: "Bahrain", OM: "Oman", JO: "Jordan", MA: "Morocco", KE: "Kenya",
  GH: "Ghana", PH: "Philippines", ID: "Indonesia", TH: "Thailand", VN: "Vietnam", PK: "Pakistan", MY: "Malaysia",
  RO: "Romania", BG: "Bulgaria", SK: "Slovakia", SI: "Slovenia", RS: "Serbia", EE: "Estonia", LV: "Latvia",
  IS: "Iceland", AR: "Argentina", CL: "Chile", CO: "Colombia", PE: "Peru", CY: "Cyprus", MT: "Malta",
};

function isoCountry(code: string): string | null {
  return ISO[code.trim().toUpperCase()] ?? null;
}

/* -------------------------------------------------------------------------- */
/* Text address blocks                                                         */
/* -------------------------------------------------------------------------- */

type Parsed = Pick<
  ExtractedLocation,
  "city" | "state" | "country" | "streetAddress" | "addressLine2" | "postalCode" | "countryFromPostcode"
>;

const ORG_WORDS =
  /\b(ltd|limited|inc|llc|llp|plc|gmbh|sarl|sas|s\.?a\.?|b\.?v\.?|ag|corporation|corp|university|press|department|partners)\b\.?/i;

function splitParts(lines: string[]): string[] {
  return lines
    .flatMap((line) => line.split(/\s*,\s*|\s+[|·•]\s+/))
    // "AGORA GLOBAL PARTNERS LLP at 128" → the organisation, then the number.
    .flatMap((part) => {
      const at = part.match(/^(.+?)\s+at\s+(\d.*)$/i);
      return at && ORG_WORDS.test(at[1]) ? [at[1], at[2]] : [part];
    })
    // "Registered Address: 4 Riversdale Crescent" → "4 Riversdale Crescent"
    // Any short "<words> address:" label ("Mailing address:", "Registered office address:").
    .map((part) => part.replace(/^(?:[a-z][a-z ]{0,30}?)?ad+ress(es)?\s*:\s*/i, "").trim())
    // "AQA Education (registered office: Devas Street" → "Devas Street"; "Manchester M15 6EX)" → "Manchester M15 6EX".
    .map((part) => part.replace(/^[^()]*\((?:registered|head|principal) office(?: address)?\s*:?\s*/i, "").replace(/^\(|\)$/g, "").trim())
    // Punctuation-only fragments ("." between two commas) are not parts.
    .filter((part) => /[^\s.,;:|·•\-–—()]/.test(part));
}

/**
 * Cuts an address block into fields. Returns null when the block lacks the
 * shape of a postal address (a recognised postcode plus a street line), so
 * stray numbers in a footer never become an office.
 */
export function parseAddressBlock(lines: string[]): Parsed | null {
  const parts = splitParts(lines);
  if (!parts.length) return null;

  let country: string | null = null;
  let countryFromPostcode = false;
  let postalCode: string | null = null;
  let city: string | null = null;
  let state: string | null = null;
  let postalIndex = -1;

  // Trailing country part.
  const lastCountry = countryFromLine(parts[parts.length - 1]);
  if (lastCountry) {
    country = lastCountry;
    parts.pop();
  }

  for (let i = parts.length - 1; i >= 0 && postalIndex < 0; i -= 1) {
    const part = parts[i];
    const uk = ukPostcode(part);
    if (uk && (!country || country === "United Kingdom")) {
      postalCode = `${uk[1]} ${uk[2]}`;
      postalIndex = i;
      const at = part.toUpperCase().indexOf(uk[0]);
      const before = part.slice(0, at).trim();
      const after = part.slice(at + uk[0].length).trim();
      // "Chelmsford CM1 1AA" or, less often, "EH12 5QT Edinburgh".
      if (before) city = before;
      else if (after && !/\d/.test(after) && /[a-z]/i.test(after)) city = after;
      if (!country) {
        country = "United Kingdom";
        countryFromPostcode = true;
      }
      break;
    }
    const us = part.match(US_STATE_ZIP);
    if (us && US_STATES.has(us[1]) && (!country || country === "United States")) {
      postalCode = us[2] + (part.match(/\d{5}(-\d{4})/)?.[1] ?? "");
      state = us[1];
      postalIndex = i;
      const before = part.slice(0, part.indexOf(us[0])).trim();
      if (before) city = before;
      if (!country) {
        country = "United States";
        countryFromPostcode = true;
      }
      break;
    }
    const eu = part.match(EU_POSTCODE_CITY);
    if (eu && country && !/^[A-Z]{1,3}$/.test(eu[2].trim())) {
      postalCode = eu[1];
      city = eu[2].trim();
      postalIndex = i;
      break;
    }
    const cp = part.match(CITY_POSTCODE);
    if (cp && country) {
      city = cp[1].trim();
      postalCode = cp[2];
      postalIndex = i;
      break;
    }
  }

  if (postalIndex < 0) return null;

  let rest = parts.slice(0, postalIndex);
  // A country printed between the city and the postcode ("London, United Kingdom, N11 1GN").
  while (rest.length && countryFromLine(rest[rest.length - 1])) {
    country = country ?? countryFromLine(rest[rest.length - 1]);
    if (countryFromPostcode && countryFromLine(rest[rest.length - 1]) === country) countryFromPostcode = false;
    rest = rest.slice(0, -1);
  }
  // Region / county directly before the postcode (UK "Essex", US city line already split).
  if (!state && rest.length && UK_REGIONS.has(rest[rest.length - 1].toLowerCase()) && country === "United Kingdom") {
    state = rest[rest.length - 1];
    rest = rest.slice(0, -1);
  }
  if (country === "United States" && rest.length && US_STATE_NAMES.has(rest[rest.length - 1].toLowerCase())) {
    state = state ?? rest[rest.length - 1];
    rest = rest.slice(0, -1);
  }
  if (city && countryFromLine(city)) {
    // "Glenside, United Kingdom PE11 3SA": the word before the postcode was the country.
    country = country ?? countryFromLine(city);
    city = null;
  }
  if (!city && rest.length > 1 && !/\d/.test(rest[rest.length - 1]) && !isStreetPart(rest[rest.length - 1])) {
    city = rest[rest.length - 1];
    rest = rest.slice(0, -1);
  }
  if (country === "United Kingdom" && !state && city && UK_REGIONS.has(city.toLowerCase())) {
    // "Bristol, England" left the nation as the only candidate — it is a region, not a city.
    state = city;
    city = null;
  }

  // The street starts at the first part that looks like one; anything above it
  // (a menu item, a company name) is not part of the address.
  const firstStreet = rest.findIndex((part) => isStreetPart(part));
  if (firstStreet < 0) return null;
  rest = rest.slice(firstStreet, firstStreet + 3);
  const streetAddress = rest.slice(0, 2).join(", ");
  // "Suite 900" or "#500" alone names no street.
  if (!/[a-z]{3,}/i.test(streetAddress.replace(/\b(suite|ste|unit|floor|room|office|level|box)\b/gi, ""))) return null;
  const addressLine2 = rest.length > 2 ? rest[2] : null;

  return { city, state, country, streetAddress, addressLine2, postalCode, countryFromPostcode };
}

/** Address blocks in visible text: each postcode line plus up to four lines above it. */
export function extractTextLocations(html: string): ExtractedLocation[] {
  const out: ExtractedLocation[] = [];

  // <address> elements are an explicit statement that the content is an address.
  for (const match of Array.from(html.matchAll(/<address\b[^>]*>([\s\S]*?)<\/address>/gi))) {
    const lines = htmlToLines(match[1]).filter((line) => !NOT_ADDRESS.test(line));
    const labelLine = lines[0] && isOfficeLabel(lines[0]) && !/\d/.test(lines[0]) ? lines.shift() ?? null : null;
    const parsed = parseAddressBlock(lines.slice(0, 6));
    if (parsed) out.push(fromParsed(parsed, labelLine, "address-tag", lines.join(", ")));
  }

  const lines = htmlToLines(html);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.length > 160) continue;
    const hasPostcode =
      !!ukPostcode(line) ||
      (US_STATE_ZIP.test(line) && US_STATES.has(line.match(US_STATE_ZIP)?.[1] ?? "")) ||
      EU_POSTCODE_CITY.test(line) ||
      /\b\d{4,5}\b/.test(line);
    if (!hasPostcode || NOT_ADDRESS.test(line)) continue;

    // Walk up to four lines back while they still look like address lines.
    let start = i;
    for (let back = 1; back <= 4 && i - back >= 0; back += 1) {
      const prev = lines[i - back];
      if (prev.length > 90 || NOT_ADDRESS.test(prev) || isOfficeLabel(prev)) break;
      // The end of another address (its own postcode or country line) — this block starts after it.
      if (ukPostcode(prev) || (US_STATE_ZIP.test(prev) && US_STATES.has(prev.match(US_STATE_ZIP)?.[1] ?? "")) || countryFromLine(prev)) break;
      start = i - back;
    }
    const label = start > 0 && isOfficeLabel(lines[start - 1]) ? lines[start - 1] : null;
    const block = lines.slice(start, i + 1);
    // A country on its own line after the postcode belongs to the block.
    if (lines[i + 1] && countryFromLine(lines[i + 1])) block.push(lines[i + 1]);
    const parsed = parseAddressBlock(block);
    if (!parsed) continue;
    out.push({ ...fromParsed(parsed, label, "text", block.join(", ")), context: lines.slice(Math.max(0, start - 3), start).join(" ") });
  }
  return out;
}

function fromParsed(parsed: Parsed, label: string | null, method: ExtractedLocation["method"], rawText: string): ExtractedLocation {
  const name = label && !isGenericLabel(label) ? label.replace(/[:.]$/, "").trim() : null;
  return {
    officeName: name,
    officeType: officeTypeFromLabel(name),
    region: null,
    latitude: null,
    longitude: null,
    method,
    rawText,
    ...parsed,
  };
}

/* -------------------------------------------------------------------------- */
/* Dedupe, confidence, status                                                  */
/* -------------------------------------------------------------------------- */

function norm(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
}

/** Same office ⇔ same postcode and street start (or same city + country when there is no street). */
export function locationDedupeKey(location: Pick<ExtractedLocation, "postalCode" | "streetAddress" | "city" | "country">): string {
  const street = norm(location.streetAddress).slice(0, 24);
  const postal = norm(location.postalCode);
  if (postal || street) return `p:${postal}|s:${street}`;
  return `c:${norm(location.city)}|n:${norm(location.country)}`;
}

/** Fields filled — used to prefer the richer of two reads of one office. */
function completeness(location: ExtractedLocation): number {
  return [location.streetAddress, location.city, location.postalCode, location.country, location.state, location.officeName].filter(Boolean).length;
}

/** Merges duplicates found on one or several pages, keeping the richer read and any label. */
export function dedupeLocations(locations: ExtractedLocation[]): ExtractedLocation[] {
  const byKey = new Map<string, ExtractedLocation>();
  const rank = { registry: 4, jsonld: 3, "address-tag": 2, text: 1 } as const;
  for (const location of locations) {
    const key = locationDedupeKey(location);
    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, location);
      continue;
    }
    const better =
      completeness(location) > completeness(seen) ||
      (completeness(location) === completeness(seen) && rank[location.method] > rank[seen.method])
        ? location
        : seen;
    const other = better === location ? seen : location;
    byKey.set(key, {
      ...better,
      officeName: better.officeName ?? other.officeName,
      officeType: better.officeType !== "UNCLASSIFIED" ? better.officeType : other.officeType,
      latitude: better.latitude ?? other.latitude,
      longitude: better.longitude ?? other.longitude,
    });
  }
  return Array.from(byKey.values());
}

export type Scored = { score: number; factors: string[]; status: LocationStatus };

/**
 * Explainable confidence, 0–95. Every point is a named factor stored with the
 * row, and the cap is below 100 because a website can be out of date.
 */
export function scoreLocation(location: ExtractedLocation, pageKind: PageKind): Scored {
  const factors: string[] = [];
  let score = 0;
  const add = (points: number, why: string) => {
    score += points;
    factors.push(`+${points} ${why}`);
  };

  if (location.method === "registry") {
    add(25, "official government company register");
    add(20, "structured register record");
  } else {
    add(20, "published on the company's own website");
    if (location.method === "jsonld") add(20, "structured schema.org address markup");
    else if (location.method === "address-tag") add(12, "marked up as an <address> element");
    else add(5, "address block in page text");

    if (pageKind === "contact" || pageKind === "locations") add(15, `found on the official ${pageKind} page`);
    else if (pageKind === "legal") add(12, "found on the official legal/imprint page");
    else if (pageKind === "about") add(10, "found on the official about page");
    else add(8, "found in the site footer/home page");
  }

  if (location.officeName) add(8, "explicitly labelled office");
  if (location.streetAddress) add(10, "street address present");
  if (location.city) add(8, "city present");
  if (location.postalCode) add(8, "postal code present");
  if (location.country && !location.countryFromPostcode) add(6, "country printed");
  else if (location.country) add(3, "country from postcode format");

  score = Math.min(95, score);
  const complete = !!(location.streetAddress && location.postalCode && location.country && (location.city || location.state));
  const status: LocationStatus = complete && score >= 70 ? "VERIFIED" : score >= 55 ? "PARTIALLY_VERIFIED" : "NEEDS_REVIEW";
  return { score, factors, status };
}

/** One exhibitor's overall status from what was saved for it. */
export function jobStatusFor(statuses: LocationStatus[]): JobStatus {
  if (!statuses.length) return "NOT_FOUND";
  if (statuses.includes("VERIFIED")) return "VERIFIED";
  if (statuses.includes("PARTIALLY_VERIFIED")) return "PARTIALLY_VERIFIED";
  return "NEEDS_REVIEW";
}

/* -------------------------------------------------------------------------- */
/* Page discovery                                                              */
/* -------------------------------------------------------------------------- */

const PAGE_PATTERNS: Array<[PageKind, RegExp]> = [
  ["contact", /contact|get-in-touch|kontakt|contacto|contatti|iletisim|impressum|find-us|reach-us/i],
  ["locations", /locations?|offices?|where-we-are|our-offices|standorte|global-presence/i],
  ["legal", /impressum|imprint|legal|mentions-legales|aviso-legal|note-legali|privacy|terms|conditions|cookie-policy|disclaimer|colofon/i],
  ["about", /about|who-we-are|company|uber-uns|over-ons|qui-sommes/i],
];

export function pageKindOf(url: string, homepage: string): PageKind {
  try {
    const path = new URL(url).pathname;
    if (path === "/" || url === homepage) return "home";
    for (const [kind, pattern] of PAGE_PATTERNS) if (pattern.test(path)) return kind;
  } catch {
    /* fall through */
  }
  return "other";
}

/**
 * Contact / locations / about links on the homepage, same site only, best
 * first. Anchor text counts as much as the path ("Contact us" → /support/x).
 */
export function findCandidatePages(html: string, baseUrl: string, max = 4): string[] {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return [];
  }
  const host = base.hostname.replace(/^www\./, "");
  const scored = new Map<string, number>();
  for (const match of Array.from(html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi))) {
    let url: URL;
    try {
      url = new URL(decodeHtml(match[1]), base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || url.hostname.replace(/^www\./, "") !== host) continue;
    if (/\.(pdf|jpe?g|png|gif|svg|zip|docx?)$/i.test(url.pathname)) continue;
    const text = htmlToLines(match[2]).join(" ").toLowerCase();
    const haystack = `${url.pathname.toLowerCase()} ${text}`;
    let score = 0;
    if (/contact|get in touch|get-in-touch|kontakt|find us|find-us/.test(haystack)) score = 30;
    else if (/locations?\b|offices?\b|where we are|global presence/.test(haystack)) score = 25;
    else if (/impressum|imprint|legal notice|mentions l[ée]gales|aviso legal|colofon/.test(haystack)) score = 22;
    else if (/privacy|terms|conditions|legal/.test(haystack)) score = 15;
    else if (/about/.test(haystack)) score = 10;
    if (!score) continue;
    url.hash = "";
    const key = url.toString();
    scored.set(key, Math.max(scored.get(key) ?? 0, score));
  }
  return Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([url]) => url)
    .filter((url) => url.replace(/\/$/, "") !== base.toString().replace(/\/$/, ""))
    .slice(0, max);
}

/** Common contact paths tried when the homepage links none (still the official site). */
export const FALLBACK_CONTACT_PATHS = ["/contact", "/contact-us", "/contact/"];

/**
 * Deeper pass for exhibitors the first pass found nothing for: the pages where
 * companies print a registered address even when the contact page does not.
 */
export const DEEP_FALLBACK_PATHS = [
  "/contact-us", "/contact", "/about", "/about-us", "/impressum", "/imprint", "/legal", "/legal-notice",
  "/privacy-policy", "/privacy", "/terms", "/terms-and-conditions", "/kontakt", "/mentions-legales",
];

/** Contact / legal / about URLs on the same site listed in a sitemap, best first. */
export function pagesFromSitemap(xml: string, baseUrl: string, max = 6): string[] {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.replace(/^www\./, "");
  } catch {
    return [];
  }
  const ranked: Array<[string, number]> = [];
  for (const match of Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi))) {
    const url = decodeHtml(match[1]);
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (parsed.hostname.replace(/^www\./, "") !== host) continue;
    const path = parsed.pathname.toLowerCase();
    // Skip localised duplicates of the same page beyond the first.
    let score = 0;
    if (/contact|kontakt|get-in-touch|find-us/.test(path)) score = 30;
    else if (/locations?|offices?/.test(path)) score = 25;
    else if (/impressum|imprint|legal|mentions-legales|aviso-legal/.test(path)) score = 22;
    else if (/privacy|terms/.test(path)) score = 15;
    else if (/about/.test(path)) score = 10;
    if (score && path.split("/").filter(Boolean).length <= 3) ranked.push([parsed.toString(), score - path.length / 100]);
  }
  return ranked
    .sort((a, b) => b[1] - a[1])
    .map(([url]) => url)
    .filter((url, i, all) => all.indexOf(url) === i)
    .slice(0, max);
}

/** Sitemap URLs a robots.txt declares. */
export function sitemapsFromRobots(text: string): string[] {
  return Array.from(text.matchAll(/^\s*sitemap:\s*(\S+)/gim)).map((m) => m[1]);
}

/**
 * A register's one-line address ("Unit 28, 46 The Calls, Leeds, England, LS2 7EY")
 * as a location. Fields come only from that line.
 */
export function locationFromRegisterAddress(address: string, officeName = "Registered office"): ExtractedLocation | null {
  const parsed = parseAddressBlock([address]);
  if (!parsed) return null;
  return {
    officeName,
    officeType: officeTypeFromLabel(officeName),
    region: null,
    latitude: null,
    longitude: null,
    method: "registry",
    rawText: address,
    ...parsed,
  };
}

/* -------------------------------------------------------------------------- */
/* robots.txt                                                                  */
/* -------------------------------------------------------------------------- */

/** Disallow rules for User-agent: * (the only group a generic crawler belongs to). */
export function parseRobots(text: string): string[] {
  const rules: string[] = [];
  let applies = false;
  let sawRule = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const [field, ...rest] = line.split(":");
    const value = rest.join(":").trim();
    if (/^user-agent$/i.test(field)) {
      if (sawRule) {
        applies = false;
        sawRule = false;
      }
      if (value === "*") applies = true;
    } else if (/^disallow$/i.test(field)) {
      sawRule = true;
      if (applies && value) rules.push(value);
    } else if (/^allow$/i.test(field)) {
      sawRule = true;
    }
  }
  return rules;
}

export function robotsAllows(rules: string[], path: string): boolean {
  return !rules.some((rule) => {
    const pattern = "^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
    return new RegExp(pattern).test(path);
  });
}

/* -------------------------------------------------------------------------- */
/* Display helpers (shared with the UI)                                        */
/* -------------------------------------------------------------------------- */

export const OFFICE_TYPE_LABEL: Record<OfficeType, string> = {
  HEADQUARTERS: "Headquarters",
  REGIONAL_OFFICE: "Regional Office",
  BRANCH_OFFICE: "Branch Office",
  SALES_OFFICE: "Sales Office",
  MANUFACTURING: "Manufacturing Facility",
  OTHER: "Other",
  UNCLASSIFIED: "Office Location",
};

/** One line, in printed order, for copying and for the Google Maps query. */
export function fullAddress(location: {
  streetAddress?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
}): string {
  return [location.streetAddress, location.addressLine2, location.city, location.state, location.postalCode, location.country]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
}

/** Google Maps link: published coordinates when the page gave them, else the printed address. */
export function googleMapsUrl(location: Parameters<typeof fullAddress>[0] & { latitude?: number | null; longitude?: number | null }): string | null {
  if (location.latitude != null && location.longitude != null) {
    return `https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`;
  }
  const address = fullAddress(location);
  return address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null;
}

export type LocationSummary = {
  total: number;
  countries: number;
  headquarters: number;
  regional: number;
  lastUpdated: string | null;
};

export function summarizeLocations(
  locations: Array<{ country: string | null; officeType: string; fetchedAt: string | Date }>
): LocationSummary {
  const countries = new Set(locations.map((row) => row.country?.trim()).filter(Boolean));
  const times = locations.map((row) => new Date(row.fetchedAt).getTime()).filter(Number.isFinite);
  return {
    total: locations.length,
    countries: countries.size,
    headquarters: locations.filter((row) => row.officeType === "HEADQUARTERS").length,
    regional: locations.filter((row) => row.officeType === "REGIONAL_OFFICE").length,
    lastUpdated: times.length ? new Date(Math.max(...times)).toISOString() : null,
  };
}

/* -------------------------------------------------------------------------- */
/* Third-party addresses on legal pages                                        */
/* -------------------------------------------------------------------------- */

/** Wording that introduces somebody else's address: a regulator, a complaints body, an appointed representative. */
const THIRD_PARTY_CONTEXT =
  /information commissioner|\bico\b|supervisory authority|data protection (authority|commission)|commission nationale|\bcnil\b|\brepresentative\b|ombudsman|\bregulator\b|lodge a complaint|right to complain|complain to/i;

/** Addresses of data-protection regulators that privacy notices print. */
const KNOWN_REGULATOR_ADDRESS = /\bSK9 5AF\b|place de fontenoy|wycliffe house|wylde house/i;

const NAME_STOPWORDS = new Set([
  "ltd", "limited", "inc", "llc", "llp", "plc", "gmbh", "sarl", "sas", "group", "company", "corporation", "corp",
  "the", "and", "for", "services", "solutions", "international", "global", "partners", "education", "technology",
  "technologies", "registered", "office", "holdings", "trading",
]);

function nameTokens(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .normalize("NFKD")
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3 && !NAME_STOPWORDS.has(token))
  );
}


/**
 * The organisation an address is printed for: the last organisation name
 * (one carrying a legal form, "University", "Department" …) printed before the
 * street. "Oxford International AQA Examinations (registered address: Oxford
 * University Press, Great Clarendon Street …)" → "Oxford University Press".
 */
export function addressOwner(rawText: string, streetAddress: string | null): string | null {
  const firstStreet = (streetAddress ?? "").split(",")[0].trim();
  const at = firstStreet ? rawText.indexOf(firstStreet) : -1;
  const before = at > 0 ? rawText.slice(0, at) : "";
  const parts = before
    .split(/[,(:;]|\s+at\s+/i)
    .map((part) => part.trim())
    // "a private limited company incorporated in …" describes, it does not name.
    .filter((part) => part && !/^(a|an|the company|registered)\b/i.test(part));
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (!ORG_WORDS.test(parts[i])) continue;
    // "Breezy HR, Inc." — a bare legal form belongs to the name before it.
    if (!/[a-z]{3,}/i.test(parts[i].replace(ORG_WORDS, "")) && i > 0) return `${parts[i - 1]} ${parts[i]}`;
    return parts[i];
  }
  // "Construction EPA (registered office: …)" names its owner without a legal form.
  const labelled = before.match(/([^,(:;]{3,80}?)\s*\((?:registered|head|principal) (?:office|address)/i)?.[1]?.trim();
  return labelled ?? null;
}

/**
 * True when a block read from the exhibitor's site is plainly someone else's
 * address: a data-protection regulator, an appointed representative, or a
 * named organisation ("Oxford University Press (registered office: …)")
 * that shares no name with the exhibitor or its website.
 */
export function isThirdPartyAddress(
  location: Pick<ExtractedLocation, "rawText" | "context" | "streetAddress">,
  exhibitorName: string,
  websiteHost: string | null = null
): boolean {
  const text = `${location.context ?? ""} ${location.rawText}`;
  if (KNOWN_REGULATOR_ADDRESS.test(text)) return true;
  if (THIRD_PARTY_CONTEXT.test(text)) return true;
  const owner = addressOwner(location.rawText, location.streetAddress);
  if (owner) {
    const own = nameTokens(`${exhibitorName} ${(websiteHost ?? "").replace(/^www\./, "").split(".")[0]}`);
    const theirs = Array.from(nameTokens(owner));
    if (theirs.length && !theirs.some((token) => own.has(token) || Array.from(own).some((o) => o.startsWith(token) || token.startsWith(o)))) return true;
  }
  return false;
}
