/**
 * Duplicate prevention before anything is written. A candidate is compared
 * with every contact the CRM already shows — ExhibitorContact rows (any
 * source), the imported contact files and the directory's named contact — and
 * with what earlier batches in the same run accepted.
 *
 * Identity is proven by a normalised email or LinkedIn profile. A name alone is
 * never treated as the same person — but a same-name person at the same
 * company is still held back ("possible duplicate") rather than created, so a
 * second row for one employee cannot appear.
 */
import { linkedInProfileKey } from "@/lib/prospeo/map";
import { personNameKey } from "@/lib/contact-discovery/extract";
import type { ContactCandidate } from "@/lib/contact-discovery/candidates";

export type KnownContact = {
  exhibitorId: string | null;
  domain: string | null;
  fullName: string | null;
  email: string | null;
  personLinkedInUrl: string | null;
  /** Where it lives, for the report ("ExhibitorContact (prospeo)", "contact file x.json", "directory contact", "this run"). */
  where: string;
};

export type DuplicateVerdict =
  | { duplicate: false }
  | { duplicate: true; kind: "same person" | "possible duplicate" | "other company"; reason: string; existing: KnownContact };

export const normaliseEmail = (email: string | null | undefined) => (email ?? "").trim().toLowerCase() || null;

const sameCompany = (a: KnownContact, exhibitorId: string, domain: string | null) =>
  a.exhibitorId === exhibitorId || (!!domain && !!a.domain && a.domain === domain);

export class DuplicateIndex {
  private byEmail = new Map<string, KnownContact[]>();
  private byLinkedIn = new Map<string, KnownContact[]>();
  private byName = new Map<string, KnownContact[]>();

  constructor(known: KnownContact[] = []) {
    known.forEach((k) => this.add(k));
  }

  add(k: KnownContact) {
    const push = (map: Map<string, KnownContact[]>, key: string | null) => {
      if (!key) return;
      const list = map.get(key) ?? [];
      list.push(k);
      map.set(key, list);
    };
    push(this.byEmail, normaliseEmail(k.email));
    push(this.byLinkedIn, linkedInProfileKey(k.personLinkedInUrl));
    push(this.byName, personNameKey(k.fullName) || null);
  }

  check(c: Pick<ContactCandidate, "exhibitorId" | "domain" | "fullName" | "email" | "personLinkedInUrl">): DuplicateVerdict {
    const email = normaliseEmail(c.email);
    const li = linkedInProfileKey(c.personLinkedInUrl);
    const name = personNameKey(c.fullName);
    for (const [key, map, label] of [
      [email, this.byEmail, "email"],
      [li, this.byLinkedIn, "LinkedIn profile"],
    ] as const) {
      if (!key) continue;
      const hits = map.get(key) ?? [];
      const here = hits.find((h) => sameCompany(h, c.exhibitorId, c.domain));
      if (here) return { duplicate: true, kind: "same person", reason: `Same ${label} already stored (${here.where})`, existing: here };
      if (hits[0]) return { duplicate: true, kind: "other company", reason: `Same ${label} already stored under another company (${hits[0].where})`, existing: hits[0] };
    }
    if (name) {
      const here = (this.byName.get(name) ?? []).find((h) => sameCompany(h, c.exhibitorId, c.domain));
      if (here) return { duplicate: true, kind: "possible duplicate", reason: `A person with the same name already exists at this company (${here.where}); not created`, existing: here };
    }
    return { duplicate: false };
  }
}
