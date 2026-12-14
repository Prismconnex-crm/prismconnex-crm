// @ts-nocheck -- one-off verification script, bundled by esbuild (see README).
// READ-ONLY verification of the Contact LinkedIn column for every Batch-50 contact.
// Calls the real GET /api/exhibitors/[id] handler (session check stubbed) for each affected exhibitor, renders the
// returned contacts with the real CompanyPeopleTable exactly as bett-exhibitor-profile.tsx does, and inspects the
// Contact LinkedIn cell of every row. 4MATRIX (BETT) is rendered the same way as the design reference.
import fs from "node:fs";
import crypto from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prisma } from "@/lib/db/prisma";
import { GET } from "@/app/api/exhibitors/[id]/route";
import { CompanyPeopleTable } from "@/components/crm/company-people-table";
const B50 = "reports/contact-discovery/batch-50/";
const OUT = "reports/contact-linkedin-ui/batch-50/";
const ledger = fs.readFileSync(B50 + "ledger.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
const removed = new Set(ledger.filter((l) => l.op === "removed-by-cleanup").map((l) => l.id));
const inserted = new Set(ledger.filter((l) => l.op === "insert" && !removed.has(l.id)).map((l) => l.id));
const enriched = new Set(ledger.filter((l) => l.op.startsWith("contact-") && !inserted.has(l.id) && !removed.has(l.id)).map((l) => l.id));
const events50: any[] = JSON.parse(fs.readFileSync(B50 + "events.json", "utf8"));
const evName = Object.fromEntries(events50.filter((e) => e[2]).map((e) => [e[2], `#${e[0]} ${e[1]}`]));
const VALID = /^https:\/\/(www\.)?linkedin\.com\/in\/[^/?#\s]+\/?$/i;
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
type Cell = { anchors: string[]; icons: Array<{ tag: string; cls: string; href: string | null; title: string | null; isLinkedIn: boolean; isPlane: boolean }>; dash: boolean };
function rowsOf(html: string) {
  return Array.from(html.matchAll(/<tr class="h-\[63px\][^"]*">([\s\S]*?)<\/tr>/g), (m) => {
    const cells = Array.from(m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g), (c) => c[1]);
    const name = decode(cells[0].replace(/<[^>]+>/g, "").trim());
    const icons = Array.from(cells[1].matchAll(/<(a|span)([^>]*class="([^"]*size-9[^"]*)"[^>]*)>([\s\S]*?)<\/\1>/g), (x) => ({
      tag: x[1], cls: x[3], href: x[2].match(/href="([^"]*)"/)?.[1] ? decode(x[2].match(/href="([^"]*)"/)![1]) : null, title: x[2].match(/title="([^"]*)"/)?.[1] ?? null,
      isLinkedIn: /M20\.447|linkedin/i.test(x[4]) || /LinkedIn/.test(x[2]), isPlane: /lucide-send|<path d="M14\.536|send/i.test(x[4]),
    }));
    return { name, cell: { anchors: icons.filter((i) => i.tag === "a").map((i) => i.href!), icons, dash: icons.length === 0 } as Cell };
  });
}
async function tab(exhibitorId: string) {
  const res = await GET(new Request(`http://local/api/exhibitors/${exhibitorId}`), { params: { id: exhibitorId } });
  const data: any = await res.json();
  const html = renderToStaticMarkup(React.createElement(CompanyPeopleTable, { contacts: data.contacts ?? [], alwaysShowIcons: data.contactIconsAlways }));
  return { status: res.status, data, html, rows: rowsOf(html) };
}
const hashRows = async (where: string, params: any[]) => crypto.createHash("md5").update(JSON.stringify(await prisma.$queryRawUnsafe(`SELECT row_to_json(t)::text r FROM "ExhibitorContact" t WHERE ${where} ORDER BY id`, ...params))).digest("hex");
async function main() {
  const ids = [...inserted, ...enriched];
  const contacts = await prisma.$queryRawUnsafe<any[]>(`SELECT x.id, x."exhibitorId", x."fullName", x."personLinkedInUrl", e."eventSlug", e."companyName" FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id = x."exhibitorId" WHERE x.id = ANY($1::text[])`, ids);
  const bettIds = (await prisma.$queryRawUnsafe<any[]>(`SELECT id FROM "EventExhibitor" WHERE "eventSlug" = 'bett-show-london-2027-01-20'`)).map((r) => r.id);
  const before = { scope: await hashRows(`id = ANY($1::text[])`, [ids]), bett: await hashRows(`"exhibitorId" = ANY($1::text[])`, [bettIds]), total: (await prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int n FROM "ExhibitorContact"`))[0].n };
  // Reference: 4MATRIX on BETT.
  const fourM = (await prisma.$queryRawUnsafe<any[]>(`SELECT id FROM "EventExhibitor" WHERE "eventSlug" = 'bett-show-london-2027-01-20' AND "companyName" ILIKE '4matrix%'`))[0].id;
  const ref = await tab(fourM);
  const refRow = ref.rows.find((r) => r.cell.icons.length === 2)!;
  const REF_LI = refRow.cell.icons[0].cls, REF_PLANE = refRow.cell.icons[1].cls, REF_PLANE_TAG = refRow.cell.icons[1].tag;
  const byEx = new Map<string, any[]>(); for (const c of contacts) byEx.set(c.exhibitorId, [...(byEx.get(c.exhibitorId) ?? []), c]);
  const companies: any[] = []; const issues: string[] = [];
  let liInert = 0, checked = 0, valid = 0, liShown = 0, planeShown = 0, noUrl = 0, noUrlClean = 0, tabs = 0, tabRows = 0;
  for (const [exId, list] of byEx) {
    const t = await tab(exId); tabs++; tabRows += t.rows.length;
    const c0 = list[0];
    if (c0.eventSlug === "bett-show-london-2027-01-20") { issues.push(`BETT exhibitor in scope: ${c0.companyName}`); continue; }
    let cValid = 0, cLi = 0, cPlane = 0, cNo = 0, cProblems = 0;
    if (t.status !== 200) { issues.push(`${c0.companyName}: API ${t.status}`); cProblems++; }
    for (const c of list) {
      checked++;
      const row = t.rows.find((r) => r.name === c.fullName);
      if (!row) { issues.push(`${c0.companyName} / ${c.fullName}: row not on People tab`); cProblems++; continue; }
      const url = c.personLinkedInUrl as string | null;
      if (url) {
        if (!VALID.test(url)) { issues.push(`${c0.companyName} / ${c.fullName}: URL not a LinkedIn profile URL (${url})`); cProblems++; continue; }
        valid++; cValid++;
        const [li, plane] = row.cell.icons;
        const liOk = !!li && li.tag === "a" && li.isLinkedIn && li.href === url && li.cls === REF_LI;
        const planeOk = !!plane && plane.isPlane && plane.cls === REF_PLANE && plane.tag === REF_PLANE_TAG && row.cell.icons.length === 2;
        if (liOk) { liShown++; cLi++; } else { issues.push(`${c0.companyName} / ${c.fullName}: LinkedIn icon mismatch`); cProblems++; }
        if (planeOk) { planeShown++; cPlane++; } else { issues.push(`${c0.companyName} / ${c.fullName}: paper-plane mismatch`); cProblems++; }
      } else {
        noUrl++; cNo++;
        // No URL: both icons must still show, inert (no href), same box and colours as 4MATRIX.
        const [li, plane] = row.cell.icons;
        const liOk = !!li && li.tag === "span" && li.isLinkedIn && !li.href && li.cls === REF_LI.replace("cursor-pointer", "cursor-default");
        const planeOk = !!plane && plane.isPlane && plane.tag === "span" && !plane.href && plane.cls === REF_PLANE && row.cell.icons.length === 2 && row.cell.anchors.length === 0;
        if (liOk && planeOk) { noUrlClean++; cLi++; cPlane++; liInert++; planeShown++; } else { issues.push(`${c0.companyName} / ${c.fullName}: inert icon pair missing or mismatched`); cProblems++; }
      }
    }
    companies.push({ event: evName[c0.eventSlug] ?? c0.eventSlug, eventSlug: c0.eventSlug, company: c0.companyName, exhibitorId: exId, batchContacts: list.length, inserted: list.filter((x) => inserted.has(x.id)).length, enrichedExisting: list.filter((x) => enriched.has(x.id)).length, tabRows: t.rows.length, validLinkedIn: cValid, linkedInIconShown: cLi, paperPlaneShown: cPlane, withoutLinkedIn: cNo, problems: cProblems, status: cProblems ? "ISSUES" : "COMPLETE – both icons on every contact" });
  }
  const after = { scope: await hashRows(`id = ANY($1::text[])`, [ids]), bett: await hashRows(`"exhibitorId" = ANY($1::text[])`, [bettIds]), total: (await prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int n FROM "ExhibitorContact"`))[0].n };
  const dupes = (await prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int n FROM (SELECT "exhibitorId", lower("fullName") FROM "ExhibitorContact" WHERE "exhibitorId" = ANY($1::text[]) GROUP BY 1,2 HAVING count(*) > 1) t`, [...byEx.keys()]))[0].n;
  const result = { at: new Date().toISOString(), reference: { exhibitorId: fourM, rows: ref.rows.length, liClass: REF_LI, planeClass: REF_PLANE, planeTag: REF_PLANE_TAG, planeHref: refRow.cell.icons[1].href }, events: new Set(companies.map((c) => c.eventSlug)).size, companies: companies.length, tabs, tabRows, checked, inserted: contacts.filter((c) => inserted.has(c.id)).length, enrichedExisting: contacts.filter((c) => enriched.has(c.id)).length, valid, liShown, liInert, planeShown, noUrl, noUrlClean, issues, dupes, before, after, unchanged: before.scope === after.scope && before.bett === after.bett && before.total === after.total };
  fs.writeFileSync(OUT + "verification.json", JSON.stringify({ ...result, companies }, null, 1));
  console.log(JSON.stringify({ ...result, issues: issues.slice(0, 10), issueCount: issues.length }, null, 1));
  await prisma.$disconnect();
}
main();
