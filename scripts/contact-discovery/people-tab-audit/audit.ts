// @ts-nocheck -- one-off verification script, bundled by esbuild (see README).
/**
 * READ-ONLY People-tab audit. Builds every exhibitor's People tab exactly as GET /api/exhibitors/[id] does
 * (getCompanyContacts(domain, exhibitor, stored ExhibitorContact rows)) for ALL events in "EventExhibitor",
 * and records where each contact comes from:
 *   db        — rows saved in the "ExhibitorContact" table for that exhibitor (event-bound by exhibitorId)
 *   file      — repo contact lists (data/company-contacts/*.json), attached by domain / name / exhibitor id
 *   directory — the trade-show directory's named contact folded into an existing list
 * Writes reports/people-tab/audit/audit.json. No writes to the database.
 */
import fs from "node:fs";
import { prisma } from "@/lib/db/prisma";
import { getCompanyContacts, type CompanyContact } from "@/lib/companies/company-contacts";
import { toCompanyContact } from "@/lib/contact-discovery/people-store";
import { findShowEvents } from "@/lib/find-shows/catalog";

const domainOf = (u: string | null) => {
  if (!u) return null;
  try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; }
};
const blank = (v: unknown) => v == null || String(v).trim() === "" || String(v).trim() === "-";
const liKey = (u?: string | null) => { if (!u) return null; let d = u.trim(); try { d = decodeURIComponent(d); } catch {} return d.toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] ?? null; };
const norm = (s?: string | null) => (s ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

type Row = Record<string, any>;
async function main() {
  // Every stored contact, once (all events) — grouped by exhibitor.
  const stored = await prisma.$queryRawUnsafe<Row[]>(`SELECT * FROM "ExhibitorContact" ORDER BY "createdAt", id`);
  const storedBy = new Map<string, Row[]>();
  for (const r of stored) storedBy.set(r.exhibitorId, [...(storedBy.get(r.exhibitorId) ?? []), r]);

  const names = new Map(findShowEvents.map((e: any) => [e.slug, e.name]));
  const events = new Map<string, any>();
  const companies: Row[] = [];
  const people: Row[] = []; // one row per People-tab contact per exhibitor
  let cursor = "";
  let scanned = 0;
  for (;;) {
    const page = await prisma.$queryRawUnsafe<Row[]>(
      `SELECT id, "eventSlug", "companyName", "websiteUrl", "firstName", "lastName", "designation", email, phone, country,
              "personLinkedInUrl", "companyLinkedInUrl"
         FROM "EventExhibitor" WHERE id > $1 ORDER BY id LIMIT 20000`, cursor);
    if (!page.length) break;
    cursor = page[page.length - 1].id;
    scanned += page.length;
    for (const e of page) {
      const ev = events.get(e.eventSlug) ?? { slug: e.eventSlug, name: names.get(e.eventSlug) ?? null, exhibitors: 0 };
      ev.exhibitors++;
      events.set(e.eventSlug, ev);
      const domain = domainOf(e.websiteUrl);
      const dbRows = storedBy.get(e.id) ?? [];
      const dbContacts = dbRows.map((r) => toCompanyContact(r as never));
      const noDir = { ...e, firstName: null, lastName: null };
      const tab = (getCompanyContacts(domain, e as never, dbContacts) ?? []).filter((c) => !blank(c.fullName));
      const fileOnly = (getCompanyContacts(domain, noDir as never, []) ?? []).filter((c) => !blank(c.fullName));
      const fileAndDb = (getCompanyContacts(domain, noDir as never, dbContacts) ?? []).filter((c) => !blank(c.fullName));
      const fileCount = fileOnly.length;
      const dbShown = fileAndDb.length - fileCount; // db rows not already in the file list
      const directoryAdded = Math.max(0, tab.length - fileAndDb.length);
      const watch = tab.length > 0 || dbRows.length > 0;
      if (!watch && !TARGETS.has(e.eventSlug)) continue;
      const fileKeys = new Set(fileOnly.map((c) => norm(c.fullName)));
      const dbKeys = new Set(dbContacts.map((c) => norm(c.fullName)));
      const tabRows = tab.map((c: CompanyContact) => ({
        eventSlug: e.eventSlug, exhibitorId: e.id, companyName: e.companyName, domain,
        fullName: c.fullName, email: blank(c.email) ? null : c.email, mobile: blank(c.mobile) ? null : c.mobile,
        personLinkedInUrl: blank(c.personLinkedInUrl) ? null : c.personLinkedInUrl,
        source: dbKeys.has(norm(c.fullName)) ? "db" : fileKeys.has(norm(c.fullName)) ? "file" : "directory",
      }));
      people.push(...tabRows);
      companies.push({
        eventSlug: e.eventSlug, exhibitorId: e.id, companyName: e.companyName, domain,
        people: tab.length, dbRows: dbRows.length, dbShown, fileContacts: fileCount, directoryAdded,
        withEmail: tabRows.filter((r) => r.email).length, withMobile: tabRows.filter((r) => r.mobile).length,
        withLinkedIn: tabRows.filter((r) => r.personLinkedInUrl).length,
        dbLatestCreated: dbRows.length ? new Date(Math.max(...dbRows.map((r) => +new Date(r.createdAt)))).toISOString() : null,
        dbLatestUpdated: dbRows.length ? new Date(Math.max(...dbRows.map((r) => +new Date(r.updatedAt)))).toISOString() : null,
        dbFirstCreated: dbRows.length ? new Date(Math.min(...dbRows.map((r) => +new Date(r.createdAt)))).toISOString() : null,
        dbSources: [...new Set(dbRows.map((r) => r.source))].join(","),
        storedButHidden: dbRows.length > 0 && tab.length === 0,
      });
    }
  }
  // Duplicate checks: same person twice inside one event (LinkedIn key, else email, else name+company).
  const keyOf = (p: Row) => (liKey(p.personLinkedInUrl) && `li:${liKey(p.personLinkedInUrl)}`) || (p.email && `em:${String(p.email).toLowerCase().trim()}`) || `nm:${norm(p.fullName)}|${norm(p.companyName)}`;
  const dupWithinEvent: Row[] = [];
  const seen = new Map<string, Row>();
  for (const p of people) {
    const k = `${p.eventSlug}|${keyOf(p)}`;
    if (seen.has(k)) dupWithinEvent.push({ ...p, duplicateOf: seen.get(k)!.companyName });
    else seen.set(k, p);
  }
  // Unique people across the CRM: strong identity only where LinkedIn or email exists.
  const strong = new Set<string>(), weak = new Set<string>();
  for (const p of people) {
    const li = liKey(p.personLinkedInUrl), em = p.email && String(p.email).toLowerCase().trim();
    if (li || em) strong.add(li ? `li:${li}` : `em:${em}`); // (a person with both is keyed by LinkedIn)
    weak.add(keyOf(p));
  }
  // Same contact list showing in more than one event (file lists attach by domain/name, not by event).
  const fileListEvents = new Map<string, Set<string>>();
  for (const c of companies) if (c.fileContacts > 0) {
    const k = c.domain ?? `name:${norm(c.companyName)}`;
    fileListEvents.set(k, new Set([...(fileListEvents.get(k) ?? []), c.eventSlug]));
  }
  const crossEventFileLists = [...fileListEvents].filter(([, s]) => s.size > 1).map(([k, s]) => ({ key: k, events: [...s] }));

  const out = {
    generatedAt: new Date().toISOString(), exhibitorsScanned: scanned, eventsInCrm: events.size,
    exhibitorContactRowsTotal: stored.length,
    events: [...events.values()], companies, people, dupWithinEvent, crossEventFileLists,
    unique: { strongIdentity: strong.size, allKeys: weak.size, peopleWithoutStrongIdentity: people.filter((p) => !liKey(p.personLinkedInUrl) && !p.email).length },
    otherTables: {
      CompanyContact: Number((await prisma.$queryRawUnsafe<Row[]>(`SELECT count(*)::int n FROM "CompanyContact"`))[0].n),
      Contact: Number((await prisma.$queryRawUnsafe<Row[]>(`SELECT count(*)::int n FROM "Contact"`))[0].n),
      UnlockedContact: Number((await prisma.$queryRawUnsafe<Row[]>(`SELECT count(*)::int n FROM "UnlockedContact"`))[0].n),
      Event: Number((await prisma.$queryRawUnsafe<Row[]>(`SELECT count(*)::int n FROM "Event"`))[0].n),
    },
  };
  fs.writeFileSync("reports/people-tab/audit/audit.json", JSON.stringify(out));
  console.log(JSON.stringify({ scanned, events: events.size, storedRows: stored.length, tabPeopleRows: people.length, companiesKept: companies.length, dupWithinEvent: dupWithinEvent.length, unique: out.unique, crossEventFileLists: crossEventFileLists.length }));
  await prisma.$disconnect();
}
const TARGETS = new Set(JSON.parse(fs.readFileSync("reports/people-tab/audit/targets.json", "utf8")).map((t: any) => t.slug).filter(Boolean));
main();
