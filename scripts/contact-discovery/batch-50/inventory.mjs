import { client } from './db.mjs'; import fs from 'node:fs';
const ev = JSON.parse(fs.readFileSync('events.json','utf8'));
const c = await client();
const slugs = ev.map(e=>e[2]).filter(Boolean);
const ex = (await c.query(`SELECT id, "eventSlug", "companyName", "websiteUrl", country, phone, email, "companyLinkedInUrl" FROM "EventExhibitor" WHERE "eventSlug" = ANY($1) ORDER BY "eventSlug", lower("companyName"), id`, [slugs])).rows;
const ct = (await c.query(`SELECT x.id, x."exhibitorId", x.source, x."fullName", x.email, x.mobile, x."mobileStatus", x."personLinkedInUrl", x."companyLinkedInUrl" FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id=x."exhibitorId" WHERE e."eventSlug" = ANY($1)`, [slugs])).rows;
fs.writeFileSync('inventory.json', JSON.stringify({ at: new Date().toISOString(), exhibitors: ex, contacts: ct }));
for (const e of ev) { const xs = ex.filter(x=>x.eventSlug===e[2]); console.log(e[0], e[1].slice(0,30).padEnd(30), 'db', String(xs.length).padStart(5), 'supplied', String(e[3]).padStart(5), 'web', String(xs.filter(x=>x.websiteUrl).length).padStart(5), 'phone', xs.filter(x=>x.phone).length, 'li', xs.filter(x=>x.companyLinkedInUrl).length, 'contacts', ct.filter(t=>xs.some(x=>x.id===t.exhibitorId)).length); }
console.log('TOTAL', ex.length, 'with web', ex.filter(x=>x.websiteUrl).length, 'contacts', ct.length);
await c.end();
