// usage: node add.mjs '<exhibitorPrefix>|<Full Name as stored>|<url>|<search title evidence>' ...
import fs from 'node:fs';
const D='reports/linkedin-update/';const inv=JSON.parse(fs.readFileSync(D+'inventory.json','utf8'));
const all=Object.values(inv).flatMap(v=>v.contacts);
for (const a of process.argv.slice(2)) { const [ex,name,url,ev]=a.split('|');
  const c=all.filter(x=>x.exhibitorId.startsWith(ex)&&x.fullName===name); if(c.length!==1){console.error('NO MATCH',a);process.exitCode=1;continue;}
  fs.appendFileSync(D+'websearch-verified.jsonl',JSON.stringify({contactId:c[0].id,exhibitorId:c[0].exhibitorId,fullName:name,url:url.replace(/\/$/,'').replace(/^https:\/\/[a-z]{2}\.linkedin/,'https://www.linkedin'),evidence:ev})+'\n'); }
console.log(fs.readFileSync(D+'websearch-verified.jsonl','utf8').trim().split('\n').length,'total');
