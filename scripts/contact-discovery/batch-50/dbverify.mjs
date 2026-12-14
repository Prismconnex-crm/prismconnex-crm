// READ-ONLY database verification of this run's writes.
import fs from 'node:fs'; import { client } from './db.mjs';
const timing = JSON.parse(fs.readFileSync('timing.json', 'utf8'));
const ev = JSON.parse(fs.readFileSync('events.json', 'utf8')); const slugs = ev.map((e) => e[2]).filter(Boolean).filter((s) => s !== 'bett-show-london-2027-01-20');
const L = fs.readFileSync('ledger.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const removed = new Set(L.filter((l) => l.op === 'removed-by-cleanup').map((l) => l.id)); const ins = L.filter((l) => l.op === 'insert' && !removed.has(l.id)).map((l) => l.id); const insSet = new Set(ins);
const backup = JSON.parse(fs.readFileSync(JSON.parse(fs.readFileSync('backup-done.json', 'utf8')).file, 'utf8'));
const c = await client();
const q = async (s, p) => (await c.query(s, p)).rows;
const [n] = await q(`SELECT count(*)::int n, count(*) FILTER (WHERE coalesce("companyLinkedInUrl",'')<>'')::int with_cli, count(*) FILTER (WHERE coalesce("companyLinkedInUrl",'')='')::int no_cli, count(DISTINCT "exhibitorId") FILTER (WHERE coalesce("companyLinkedInUrl",'')='')::int cos_no_cli,
  count(*) FILTER (WHERE coalesce(mobile,'')='')::int no_mob, count(DISTINCT "exhibitorId") FILTER (WHERE coalesce(mobile,'')='')::int cos_no_mob, count(*) FILTER (WHERE "mobileStatus"='COMPANY' AND coalesce(mobile,'')<>'')::int fallback, count(*) FILTER (WHERE source='public-web')::int pw FROM "ExhibitorContact" WHERE id = ANY($1)`, [ins]);
const [scope] = await q(`SELECT count(*)::int n FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id=x."exhibitorId" WHERE e."eventSlug" = ANY($1)`, [slugs]);
const [wrong] = await q(`SELECT count(*)::int n FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id=x."exhibitorId" WHERE x.id = ANY($1) AND x."companyName" IS DISTINCT FROM e."companyName"`, [ins]);
const [dup] = await q(`SELECT count(*)::int n FROM (SELECT x."exhibitorId", lower(x."fullName") k FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id=x."exhibitorId" WHERE e."eventSlug" = ANY($1) GROUP BY 1,2 HAVING count(*)>1) t`, [slugs]);
const pre = backup.ExhibitorContact.filter((r) => backup.EventExhibitor.some((x) => x.id === r.exhibitorId && slugs.includes(x.eventSlug)));
const now = new Map((await q(`SELECT id, mobile, "companyLinkedInUrl", "fullName", email, "jobTitle" FROM "ExhibitorContact" WHERE id = ANY($1)`, [pre.map((r) => r.id)])).map((r) => [r.id, r]));
const preserved = pre.filter((r) => (r.mobile || '').trim() && now.get(r.id)?.mobile === r.mobile).length;
const protectedChanged = pre.filter((r) => { const x = now.get(r.id); return !x || x.fullName !== r.fullName || x.email !== r.email || x.jobTitle !== r.jobTitle || ((r.mobile || '').trim() && x.mobile !== r.mobile); }).length;
const bettIds = new Set(backup.EventExhibitor.filter((x) => x.eventSlug === 'bett-show-london-2027-01-20').map((x) => x.id));
const bettPre = backup.ExhibitorContact.filter((r) => bettIds.has(r.exhibitorId));
const bettNow = await q(`SELECT row_to_json(t) r FROM "ExhibitorContact" t WHERE "exhibitorId" = ANY($1)`, [[...bettIds]]);
const bettExNow = await q(`SELECT id, "companyLinkedInUrl", phone FROM "EventExhibitor" WHERE id = ANY($1)`, [[...bettIds]]);
const bettContactsSame = bettPre.length === bettNow.length && bettNow.every((r) => { const p = bettPre.find((b) => b.id === r.r.id); return p && JSON.stringify(p) === JSON.stringify(r.r); });
const bettExSame = bettExNow.every((r) => { const p = backup.EventExhibitor.find((b) => b.id === r.id); return p && p.companyLinkedInUrl === r.companyLinkedInUrl && p.phone === r.phone; });
const [pa] = await q(`SELECT count(*)::int n FROM "AuditLog" WHERE (entity ILIKE '%prospeo%' OR action ILIKE '%prospeo%') AND "createdAt" >= $1`, [timing.start]);
const ledgerUnrelated = await q(`SELECT count(*)::int n FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id = x."exhibitorId" WHERE x.id = ANY($1) AND NOT (e."eventSlug" = ANY($2))`, [L.filter((l) => l.op !== 'exhibitor-companyLinkedIn').map((l) => l.id), slugs]);
const existingEnriched = new Set(L.filter((l) => l.op.startsWith('contact-') && !insSet.has(l.id)).map((l) => l.id)).size;
const out = { at: new Date().toISOString(), inserted: ins.length, insertedPresentPublicWeb: n.pw, newWithCli: n.with_cli, newNoCli: n.no_cli, cosNoCli: n.cos_no_cli, newNoMobile: n.no_mob, cosNoMobile: n.cos_no_mob, fallbackThisRun: n.fallback + L.filter((l) => l.op === 'contact-mobile' && !insSet.has(l.id)).length,
  inScopeContacts: scope.n, wrongCompany: wrong.n, dupWithinCompany: dup.n, existingInScopeBefore: pre.length, existingMobilesPreserved: preserved, protectedFieldsChanged: protectedChanged, existingEnriched,
  bettUnchanged: bettContactsSame && bettExSame, bettContacts: bettNow.length, prospeoAuditSince: pa.n, writesOutsideScope: ledgerUnrelated[0].n };
fs.writeFileSync('db-verification.json', JSON.stringify(out, null, 1)); console.log(out);
await c.end();
