import pg from 'pg';
import fs from 'node:fs';
const env = Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>{const i=l.indexOf('=');return [l.slice(0,i), l.slice(i+1).replace(/^"|"$/g,'')]}));
const c = new pg.Client({ connectionString: env.DIRECT_URL || env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const out = {};
for (const slug of ['100-technobuild-yekaterinburg-2026-09-29','aaos-annual-meeting-las-vegas-nv-2027-03-03']) {
  const ex = (await c.query(`SELECT id,"companyName","websiteUrl","companyLinkedInUrl","personLinkedInUrl","firstName","lastName" FROM "EventExhibitor" WHERE "eventSlug"=$1`,[slug])).rows;
  const ct = (await c.query(`SELECT ec.* FROM "ExhibitorContact" ec JOIN "EventExhibitor" e ON e.id=ec."exhibitorId" WHERE e."eventSlug"=$1`,[slug])).rows;
  out[slug] = { exhibitors: ex, contacts: ct };
  const withPeople = new Set(ct.map(r=>r.exhibitorId));
  console.log(slug, 'exhibitors', ex.length, 'withPeople', withPeople.size, 'contacts', ct.length,
   'contactsWithLI', ct.filter(r=>r.personLinkedInUrl).length,
   'contactRowsCoLI', ct.filter(r=>r.companyLinkedInUrl).length,
   'exWithPeople&CoLI', ex.filter(e=>withPeople.has(e.id)&&e.companyLinkedInUrl).length,
   'sources', JSON.stringify(ct.reduce((a,r)=>(a[r.source]=(a[r.source]||0)+1,a),{})));
}
fs.writeFileSync(process.argv[2], JSON.stringify(out,null,1));
await c.end();
