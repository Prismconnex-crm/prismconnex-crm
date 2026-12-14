/**
 * The People-tab side of free contact discovery, on the existing
 * ExhibitorContact table (no new tables, no schema change).
 *
 * - Rows are tagged source = "public-web"; externalId is the normalised email,
 *   else the LinkedIn key, else the name key, so the existing
 *   @@unique([exhibitorId, source, externalId]) makes re-runs idempotent.
 * - Insert-only: nothing existing is updated or deleted.
 * - Every inserted id goes to a ledger; rollback deletes exactly those ids and
 *   only when their source is still "public-web".
 * - Writes are refused against any non-local database unless explicitly
 *   overridden (assertWritableDatabase) — the shared Supabase instance is not
 *   written by default.
 *
 * Evidence (source URL, quote, collection date, confidence) has no column on
 * ExhibitorContact, so it stays in the research files and reports.
 */
import { linkedInProfileKey } from "@/lib/prospeo/map";
import { personNameKey } from "@/lib/contact-discovery/extract";
import { normaliseEmail } from "@/lib/contact-discovery/duplicate-check";
import type { ContactCandidate } from "@/lib/contact-discovery/candidates";
import type { CompanyContact } from "@/lib/companies/company-contacts";

export const PUBLIC_WEB_SOURCE = "public-web";

export type StoredRow = {
  id: string;
  exhibitorId: string;
  source: string;
  externalId: string | null;
  linkedinKey: string | null;
  fullName: string;
  personLinkedInUrl: string | null;
  companyName: string | null;
  companyLinkedInUrl: string | null;
  jobTitle: string | null;
  email: string | null;
  emailStatus: string | null;
  mobile: string | null;
  mobileStatus: string | null;
  country: string | null;
};

export type NewRow = Omit<StoredRow, "id">;

/** The slice of the Prisma client used here (fakes implement it in tests). */
export type PeopleStore = {
  exhibitorContact: {
    findMany(args: { where: Record<string, unknown>; orderBy?: unknown }): Promise<StoredRow[]>;
    create(args: { data: NewRow }): Promise<StoredRow>;
    deleteMany(args: { where: Record<string, unknown> }): Promise<{ count: number }>;
  };
  $transaction<T>(fn: (tx: PeopleStore) => Promise<T>): Promise<T>;
};

export class SharedDatabaseWriteBlocked extends Error {
  constructor(host: string) {
    super(
      `Refusing to write contacts to ${host}: it is not a local database. ` +
        `Set CONTACT_DISCOVERY_ALLOW_SHARED_DB=I_HAVE_A_BACKUP only after taking a backup and getting approval.`
    );
    this.name = "SharedDatabaseWriteBlocked";
  }
}

/** Host of a postgres URL without credentials. */
export function databaseHost(url: string | undefined): string {
  if (!url) return "(no DATABASE_URL)";
  try {
    return new URL(url).hostname;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

export function assertWritableDatabase(url: string | undefined, env: Record<string, string | undefined> = process.env): void {
  const host = databaseHost(url);
  const local = /^(localhost|127\.0\.0\.1|::1|\[::1\])$/.test(host);
  if (!local && env.CONTACT_DISCOVERY_ALLOW_SHARED_DB !== "I_HAVE_A_BACKUP") throw new SharedDatabaseWriteBlocked(host);
}

export function externalIdFor(c: Pick<ContactCandidate, "email" | "personLinkedInUrl" | "fullName">): string {
  const email = normaliseEmail(c.email);
  if (email) return `email:${email}`;
  const li = linkedInProfileKey(c.personLinkedInUrl);
  if (li) return `li:${li}`;
  return `name:${personNameKey(c.fullName)}`;
}

export function rowFor(c: ContactCandidate, companyLinkedInUrl: string | null): NewRow {
  return {
    exhibitorId: c.exhibitorId,
    source: PUBLIC_WEB_SOURCE,
    externalId: externalIdFor(c),
    linkedinKey: linkedInProfileKey(c.personLinkedInUrl),
    fullName: c.fullName,
    personLinkedInUrl: c.personLinkedInUrl,
    companyName: c.companyName,
    companyLinkedInUrl,
    jobTitle: c.jobTitle,
    email: normaliseEmail(c.email),
    // Left null on purpose: a published address is not a verified-deliverable one.
    emailStatus: null,
    // Public business phone printed with the person (often a switchboard).
    mobile: c.phone,
    mobileStatus: null,
    country: c.country,
  };
}

export type ImportOutcome = { candidate: ContactCandidate; status: "Imported" | "Import Failed" | "Verification Failed"; id?: string; error?: string };

/** Insert one company's eligible, de-duplicated contacts in a transaction, then read them back. */
export async function importCompanyContacts(
  store: PeopleStore,
  candidates: ContactCandidate[],
  companyLinkedInUrl: string | null,
  ledger: (entry: { id: string; exhibitorId: string; externalId: string | null; at: string }) => void
): Promise<ImportOutcome[]> {
  if (candidates.length === 0) return [];
  let created: StoredRow[];
  try {
    created = await store.$transaction(async (tx) => {
      const rows: StoredRow[] = [];
      for (const c of candidates) rows.push(await tx.exhibitorContact.create({ data: rowFor(c, companyLinkedInUrl) }));
      return rows;
    });
  } catch (error) {
    return candidates.map((candidate) => ({ candidate, status: "Import Failed" as const, error: (error as Error).message }));
  }
  const at = new Date().toISOString();
  created.forEach((r) => ledger({ id: r.id, exhibitorId: r.exhibitorId, externalId: r.externalId, at }));
  // Read every row back from the database and compare with what was intended.
  const reread = new Map(
    (await store.exhibitorContact.findMany({ where: { id: { in: created.map((r) => r.id) } } })).map((r) => [r.id, r])
  );
  return candidates.map((candidate, i) => {
    const id = created[i].id;
    const problem = checkRow(reread.get(id) ?? null, candidate, companyLinkedInUrl);
    return problem ? { candidate, status: "Verification Failed" as const, id, error: problem } : { candidate, status: "Imported" as const, id };
  });
}

/** null when the saved row matches the candidate on every identifying field. */
export function checkRow(saved: StoredRow | null, c: ContactCandidate, companyLinkedInUrl: string | null): string | null {
  if (!saved) return "Saved row not found on read-back";
  const want = rowFor(c, companyLinkedInUrl);
  for (const key of ["exhibitorId", "source", "fullName", "email", "jobTitle", "externalId"] as const) {
    if ((saved[key] ?? null) !== (want[key] ?? null)) return `Read-back mismatch on ${key}`;
  }
  return null;
}

/** Undo an import: delete exactly the ledger ids that still carry the public-web source. */
export async function rollbackLedger(store: PeopleStore, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const res = await store.exhibitorContact.deleteMany({ where: { id: { in: ids.slice(i, i + 500) }, source: PUBLIC_WEB_SOURCE } });
    total += res.count;
  }
  return total;
}

/** Every stored ExhibitorContact row for an exhibitor (all sources), as People-tab contacts. */
export async function listStoredExhibitorContacts(exhibitorId: string, store?: Pick<PeopleStore, "exhibitorContact">): Promise<CompanyContact[]> {
  try {
    const db = store ?? ((await import("@/lib/db/prisma")).prisma as unknown as PeopleStore);
    const rows = await db.exhibitorContact.findMany({ where: { exhibitorId }, orderBy: { createdAt: "asc" } });
    return rows.map(toCompanyContact);
  } catch (error) {
    console.error("Could not load stored exhibitor contacts:", error);
    return [];
  }
}

export function toCompanyContact(row: StoredRow): CompanyContact {
  return {
    fullName: row.fullName ?? "",
    company: row.companyName,
    jobTitle: row.jobTitle,
    email: row.email,
    mobile: row.mobile,
    country: row.country,
    personLinkedInUrl: row.personLinkedInUrl,
    companyLinkedInUrl: row.companyLinkedInUrl,
    emailStatus: row.emailStatus,
    mobileStatus: row.mobileStatus,
  };
}
