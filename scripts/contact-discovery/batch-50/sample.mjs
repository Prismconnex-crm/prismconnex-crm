import fs from 'node:fs'; import { evaluate } from './accept.mjs';
const inv = JSON.parse(fs.readFileSync('inventory.json','utf8')); const ex = new Map(inv.exhibitors.map(x=>[x.id,x]));
const rows = [];
for (const f of fs.readdirSync('.').filter(f=>/^scan.*\.jsonl$/.test(f))) for (const l of fs.readFileSync(f,'utf8').split('\n')) { if(!l) continue; const s=JSON.parse(l); const e=ex.get(s.id); for (const p of evaluate(s,e).people) rows.push([e.eventSlug.slice(0,14), e.companyName.slice(0,22), p.fullName, p.jobTitle.slice(0,45), p.email||'', p.sourceUrl.replace(/^https?:\/\/(www\.)?/,'').slice(0,45)]); }
const seed = Number(process.argv[2]||1); let x = seed; const rnd = () => (x = (x*9301+49297)%233280)/233280;
for (let i=0;i<Number(process.argv[3]||60);i++) console.log(rows[Math.floor(rnd()*rows.length)].join(' | '));
console.log('total', rows.length);
