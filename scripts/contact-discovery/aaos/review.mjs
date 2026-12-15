// Print scanned candidates compactly for human review.  node review.mjs <from> <to>   (index range over scanned exhibitors)
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const scan = JSON.parse(fs.readFileSync(`${dir}/people-scan.json`, 'utf8'));
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const [from, to] = [Number(process.argv[2] ?? 0), Number(process.argv[3] ?? 9999)];
const ids = inv.map((r) => r.id).filter((id) => scan[id]);
ids.slice(from, to).forEach((id, i) => {
  const v = scan[id];
  const short = (u) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/^[^/]+/, '').slice(0, 40) || '/';
  const c = v.candidates.filter((x) => !/(testimonial|resource|case-stud|blog|news|press|event|podcast|webinar|customer)/i.test(x.url));
  console.log(`#${from + i} ${v.company} [${v.site.replace(/^https?:\/\/(www\.)?/, '')}] ${v.pages.length}p${v.errors.length && !v.pages.length ? ' ERR ' + v.errors[0] : ''}${v.linkedinPeople.length ? ' LI-people:' + v.linkedinPeople.length : ''}`);
  for (const x of c) console.log(`   ${x.name} | ${x.title.slice(0, 70)} | ${short(x.url)}`);
});
