import pg from 'pg'; import fs from 'node:fs';
const env = Object.fromEntries(fs.readFileSync(new URL('../../../.env', import.meta.url),'utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>{const i=l.indexOf('=');return [l.slice(0,i), l.slice(i+1).replace(/^"|"$/g,'')]}));
export async function client() { const c = new pg.Client({ connectionString: env.DIRECT_URL, ssl: { rejectUnauthorized: false } }); await c.connect(); return c; }
