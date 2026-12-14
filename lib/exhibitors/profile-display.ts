/**
 * Small display rules for the exhibitor profile.
 *
 * They live here rather than inside the component because they are decisions,
 * not markup — which half of a domain a reader needs, and how a stored
 * provenance string should read on a tooltip — and because the repo has no
 * jsdom, so a pure module is the only part of the UI that can be tested.
 */

/** Bare host, lower-case: "https://www.bettshow.com/x" → "bettshow.com". */
export function prettyDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "") || null;
}

/**
 * Public suffixes long enough to need two labels removed. Anything else loses
 * only its last label, so "bettshow.com" reads "bettshow" and
 * "lucidpartnership.co.uk" reads "lucidpartnership" rather than
 * "lucidpartnership.co".
 */
const TWO_LABEL_SUFFIXES = [
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au",
  "co.nz", "co.za", "co.in", "co.jp", "co.kr", "co.il", "co.id", "co.th",
  "com.br", "com.mx", "com.ar", "com.tr", "com.cn", "com.sg", "com.hk",
  "com.my", "com.ph", "com.tw", "com.pl", "com.ua", "com.es", "com.pt",
];

/**
 * The brand half of a domain: "bettshow.com" → "bettshow".
 *
 * Shown instead of the bare host because the card is naming a publication, not
 * quoting a URL — the extension carries nothing a reader needs, and the link
 * itself still goes to the full address.
 */
export function brandFromDomain(domain: string | null | undefined): string | null {
  const host = prettyDomain(domain)?.replace(/[/?#].*$/, "").toLowerCase();
  if (!host) return null;
  const suffix = TWO_LABEL_SUFFIXES.find((entry) => host.endsWith(`.${entry}`));
  const trimmed = suffix ? host.slice(0, -(suffix.length + 1)) : host.replace(/\.[a-z]{2,}$/i, "");
  // A host with no dot at all (an intranet name) keeps its whole self rather
  // than being trimmed to nothing.
  return trimmed || host;
}

/** An absolute https URL for a bare host, so a card's link always resolves. */
export function httpsUrl(value: string | null | undefined): string | null {
  const host = prettyDomain(value);
  if (!host) return null;
  return /^https?:\/\//i.test(value ?? "") ? (value as string) : `https://${host}`;
}

/** "39 employees", "1 employee", "16,940 employees". */
export function formatHeadcount(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "employee" : "employees"}`;
}

/**
 * Turns a stored provenance string into something a reader recognises:
 * "jsonld:https://acme.com/about" → "acme.com", "wikidata:Q2283" → "Wikidata
 * (Q2283)". The prefix records how strong the evidence was, which matters to
 * an auditor reading the column and not to someone hovering a card.
 */
export function sourceLabel(origin: string | null | undefined): string {
  const value = origin?.trim();
  if (!value) return "the company's own website";
  const register = value.match(/companies-house:([0-9A-Z]{8})/i);
  if (register) return `Companies House (company ${register[1].toUpperCase()})`;
  const wikidata = value.match(/wikidata:(Q\d+)/i);
  if (wikidata) return `Wikidata (${wikidata[1].toUpperCase()})`;
  const url = value.replace(/^(jsonld|text):/i, "");
  return prettyDomain(url) ?? url;
}

/**
 * Splits one stored evidence line — "founded: <what was said> | source:
 * <origin>" — into its parts. Lines are keyed by field because a row can carry
 * employee evidence and no founding evidence, and each carries its own origin
 * because the two fields can come from different sources.
 */
export function readEvidence(
  evidence: string[],
  field: "founded" | "employees"
): { said: string | null; origin: string | null } {
  const line = evidence.find((entry) => entry.startsWith(`${field}:`));
  if (!line) return { said: null, origin: null };
  const [said, origin] = line.slice(field.length + 1).split(" | source: ");
  return { said: said?.trim() || null, origin: origin?.trim() || null };
}
