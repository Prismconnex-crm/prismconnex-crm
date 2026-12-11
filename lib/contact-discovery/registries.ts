/**
 * Free public registries used for named decision-makers (never emails):
 *
 * - Companies House public register pages (UK; no key, no cost). A company is
 *   used only on an exact normalised-name match; only active officers.
 * - Wikidata SPARQL (no key, no cost; a descriptive User-Agent is required by
 *   its policy). Matched by the company's official website (P856), current
 *   statements only (no end time): CEO (P169), chairperson (P488),
 *   director/manager (P1037).
 */
import { fold, officerDisplayName } from "@/lib/contact-discovery/extract";
import type { PageFetch } from "@/lib/contact-discovery/crawl";

export type RegistryPerson = {
  fullName: string;
  jobTitle: string;
  sourceUrl: string;
  sourceType: "Companies House" | "Wikidata";
  evidence: string;
};

const CH_BASE = "https://find-and-update.company-information.service.gov.uk";

export function companyNameKey(name: string): string {
  return fold(name)
    .replace(/[®™©]/g, "")
    .replace(/\b(ltd|limited|plc|llp|llc|inc|incorporated|sas|sarl|sa|s\.a|ag|gmbh|bv|b\.v|nv|n\.v|zrt|co|company|corp|corporation|group|uk|international|the)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "");
}

const strip = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

export async function companiesHouseOfficers(
  companyName: string,
  fetchPage: PageFetch
): Promise<{ matched: string | null; officers: RegistryPerson[]; note: string }> {
  const search = await fetchPage(`${CH_BASE}/search/companies?q=${encodeURIComponent(companyName.replace(/[®™]/g, ""))}`);
  if (!search.body) return { matched: null, officers: [], note: `Companies House search unavailable (${search.status})` };
  const hits = Array.from(search.body.matchAll(/href="(\/company\/[A-Z0-9]+)"[^>]*>\s*([\s\S]*?)<\/a>/gi)).slice(0, 6).map((m) => ({ path: m[1], name: strip(m[2]) }));
  const want = companyNameKey(companyName);
  const hit = want.length >= 3 ? hits.find((h) => companyNameKey(h.name) === want) : undefined;
  if (!hit) return { matched: null, officers: [], note: hits.length ? `Companies House: no exact name match (nearest: ${hits[0].name})` : "Companies House: no results" };
  const url = `${CH_BASE}${hit.path}/officers`;
  const page = await fetchPage(url);
  const lines = page.body.replace(/<[^>]*>/g, "\n").split("\n").map((x) => x.trim()).filter(Boolean);
  const officers: RegistryPerson[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] !== "Correspondence address") continue;
    const registerName = lines[i - 1];
    const roleIdx = lines.indexOf("Role", i);
    if (roleIdx < 0) continue;
    const status = lines[roleIdx + 1] ?? "";
    const role = lines[roleIdx + 2] ?? "";
    if (/resigned/i.test(status) || !role) continue;
    officers.push({
      fullName: officerDisplayName(registerName),
      jobTitle: role.charAt(0) + role.slice(1).toLowerCase(),
      sourceUrl: url,
      sourceType: "Companies House",
      evidence: `Active ${role.toLowerCase()} of ${hit.name} on the Companies House register`,
    });
  }
  return { matched: hit.name, officers, note: `Companies House: ${hit.name} (${officers.length} active officers)` };
}

const WD_ENDPOINT = "https://query.wikidata.org/sparql";
const WD_UA = "PrismconnexContactDiscovery/1.0 (CRM research tool; free public data only)";
const ROLE: Record<string, string> = { P169: "Chief Executive Officer", P488: "Chairperson", P1037: "Director / Manager" };

/** Official-website URL spellings that might be stored on Wikidata for a domain. */
export function websiteVariants(domain: string): string[] {
  const out: string[] = [];
  for (const scheme of ["https://", "http://"]) for (const host of [domain, `www.${domain}`]) for (const tail of ["", "/"]) out.push(`${scheme}${host}${tail}`);
  return out;
}

/** Current CEO / chair / director per domain, from Wikidata, batched. */
export async function wikidataLeaders(
  domains: string[],
  fetchImpl: typeof fetch = fetch
): Promise<{ byDomain: Map<string, RegistryPerson[]>; errors: string[] }> {
  const byDomain = new Map<string, RegistryPerson[]>();
  const errors: string[] = [];
  const unique = Array.from(new Set(domains.filter(Boolean)));
  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const values = chunk.flatMap(websiteVariants).map((u) => `<${u}>`).join(" ");
    const query = `SELECT ?site ?item ?itemLabel ?prop ?person ?personLabel WHERE {
      VALUES ?site { ${values} }
      ?item wdt:P856 ?site .
      VALUES ?prop { p:P169 p:P488 p:P1037 }
      ?item ?prop ?st .
      ?st ?ps ?person . FILTER(STRSTARTS(STR(?ps), "http://www.wikidata.org/prop/statement/P"))
      FILTER NOT EXISTS { ?st pq:P582 ?end }
      ?st wikibase:rank ?rank . FILTER(?rank != wikibase:DeprecatedRank)
      ?person wdt:P31 wd:Q5 .
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`;
    try {
      const res = await fetchImpl(`${WD_ENDPOINT}?format=json&query=${encodeURIComponent(query)}`, {
        headers: { accept: "application/sparql-results+json", "user-agent": WD_UA },
      });
      if (!res.ok) {
        errors.push(`Wikidata HTTP ${res.status} for batch starting ${chunk[0]}`);
        continue;
      }
      const json = (await res.json()) as { results: { bindings: Array<Record<string, { value: string }>> } };
      for (const b of json.results.bindings) {
        const host = new URL(b.site.value).hostname.replace(/^www\./, "");
        const prop = b.prop.value.split("/").pop() ?? "";
        const name = b.personLabel?.value;
        if (!name || /^Q\d+$/.test(name)) continue;
        const list = byDomain.get(host) ?? [];
        if (list.some((p) => p.fullName === name && p.jobTitle === ROLE[prop])) continue;
        list.push({
          fullName: name,
          jobTitle: ROLE[prop] ?? "Leader",
          sourceUrl: b.item.value,
          sourceType: "Wikidata",
          evidence: `Wikidata lists ${name} as current ${ROLE[prop] ?? prop} of ${b.itemLabel?.value ?? host} (official website ${b.site.value})`,
        });
        byDomain.set(host, list);
      }
    } catch (error) {
      errors.push(`Wikidata request failed: ${(error as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { byDomain, errors };
}
