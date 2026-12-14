// refined.json (strict name/title pairs from each exhibitor's own staff pages) → reviewed findings.json.
// Review rules applied here, decided after reading every candidate (see review notes in the AAOS report):
//   • only the exhibitor's own staff: board-only seats, advisors, investors and people named as working elsewhere are dropped;
//   • page fragments that are not people (menu items, headings) are dropped;
//   • companies whose pages list other firms' executives (news/interview pages) are dropped entirely.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const refined = JSON.parse(fs.readFileSync(`${dir}/refined.json`, 'utf8'));

// Vivex: its team page carries two different leadership line-ups (e.g. two Presidents/COOs), so it is not clear who is current.
const DROP_COMPANY = /^(Vivex|ORTHOWORLD|IQVIA|Solventum|Sharma Orthopedic|Compulink|dsm-firmenich|ARCH Medical)/;
const NOT_PERSON = new Set(['EMPLOYEE LOGIN', 'Cutting Tools', 'Public Affairs', 'How We Operate', 'Previous Episodes', 'Modular Anvil', 'Case Studies', 'STORY',
  'Sustainable Production', 'Surface Solutions Division', 'PRIVACY POLICY', 'Positioning Accessories', 'Attachments Tops', 'Distributor Inquiry',
  'Supplier Management FAQs', 'Tailored QMS Solutions', 'Referral Program', 'Ruijin Medical MFG', 'Key Milestones', 'LinkedIn', 'Patient Privacy',
  'CeramTec Management', 'Locations Directions', 'Breast Surgery Oncology', 'House Physician', 'Facilities Department', 'Linking Lives', 'Sharing Hope SC',
  'HelpDesk Portal', 'EHS Brochure', 'Patient Stories', 'Extended Leadership Team', 'Vericel History', 'Investigator Research', 'Full Bio', 'Service Support',
  'Shoreline Ventures', 'Press Releases', 'CLIENT LOGIN', 'LEARN MORE', 'Graphic Design', 'Production Planning', 'Total Hip Replacement', 'HEALTHCARE SEGMENTS',
  'Professor Duncan Tennent', 'Richard Perlman', 'Founder Co', 'Business Development', 'Senior Vice President', 'Vice President', 'Chief Executive Officer',
  'Chief Compliance Officer', 'Breg Leadership', 'Industry Solutions', 'BC Partners', 'IG BCE']);
// Named on the exhibitor's page but not its staff (other companies, outside clinicians, investors, board-only seats).
const NOT_STAFF = new Set(['Jean-Marie Berger', 'Davide Bianchi', 'Dennis Podlesak', 'Seth Rudnick', 'Karl-Heinz Frosch', 'Anna N. Miller',
  'Robert Creeden', 'Nicholas Pachuda', 'Dr. Chris Cannova', 'Dr. Andreas Ottersbach', 'Dr. Spyridon Armpis', 'Danielle Kelley', 'John Hodock', 'Arthur Lee',
  'Tamir Meiri', 'Daniel Hawkins', 'Paul Buckman', 'Maria Pacella', 'Jason Robertson', 'Rod O’Reilly', "Rod O'Reilly", 'Dr. Oron Frenkel', 'Jon Holder', 'Jim McGean',
  'Dan Mickelsen', 'Chris Danek', 'Geoffrey Rubin', 'Elli Yuz', 'Michael Yuz', 'Mr Fergal Monsell', 'Donald Hackbarth', 'David R. McAllister', 'Mia Talmor',
  'Mark De Ridder', 'Sankara Narayanan', 'Kevin M. Kaplan', 'Pascale Witz', 'Fried Vancraen', 'Sabrina Emrich', 'Simone Blank', 'Dr. Henrich Mannel',
  'Falco Pichler', 'Dr. Hadi Saleh', 'Wade Hampton', 'Peter Mercelis', 'Lennart Johansson', 'Yan Moshe', 'Tracy S. Anderson', 'Dr Chris Rumana', 'John Grotting',
  'KENJI SUKENO', 'Charles Nolet', 'Geoffrey Rubin, M.D.', 'Michael Yuz, M.D.']);
const BOARD = /^(chair(man)?( of the board)?|board (chair(man)?|director|member)|board of directors|director|chairman\/board member|director & audit committee chair|vice chairman of the board|.*independent director|member; lead independent director|chairman since .*|director since .*|chair, board of directors|board chairman( of .*)?|.*advisor.*|.*\((vice-)?chair\))$/i;
const CRED_PREFIX = /^(?:(?:B\.S\.Ed\.|MBA|CTBS|Ph\.D|MD|M\.D\.)[,.]?\s*)+[–-]\s*/;
const ADD = { // read on the page by hand where the parser missed a credentials line
  'Cor Medical Ventures': [['Brian Bowman', 'CTO'], ['Stephen Spring', 'Sr. Manager, Business Development'], ['Alyson Ronald', 'Director, Operations and Finance']],
};
const CC = { de: 'Germany', it: 'Italy', ch: 'Switzerland', be: 'Belgium', fr: 'France', nl: 'Netherlands', 'co.uk': 'United Kingdom', uk: 'United Kingdom', se: 'Sweden', es: 'Spain', pt: 'Portugal', pl: 'Poland', 'co.kr': 'South Korea', kr: 'South Korea', cn: 'China', 'com.cn': 'China', jp: 'Japan', 'co.jp': 'Japan', in: 'India', 'co.in': 'India', 'com.br': 'Brazil', 'org.br': 'Brazil', 'com.tr': 'Turkey', 'co.il': 'Israel', at: 'Austria', dk: 'Denmark', fi: 'Finland', no: 'Norway', ie: 'Ireland', gr: 'Greece', 'com.mx': 'Mexico', ca: 'Canada', 'com.au': 'Australia', nz: 'New Zealand', 'co.nz': 'New Zealand' };
const findings = {};
const review = [];
for (const [id, v] of Object.entries(refined)) {
  const r = inv.find((x) => x.id === id);
  if (!r) continue;
  const people = new Map();
  if (!DROP_COMPANY.test(v.company)) {
    for (const [url, page] of Object.entries(v.pages)) {
      for (const p of page.people) {
        let name = p.name.replace(/\s+/g, ' ').trim();
        let title = p.title.replace(/\s+/g, ' ').replace(CRED_PREFIX, '').replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},\\s*`), '').replace(/^MD — /, '').trim();
        const why = NOT_PERSON.has(name) ? 'not a person' : NOT_STAFF.has(name) ? 'not exhibitor staff' : BOARD.test(title) ? 'board/advisory seat only' : null;
        if (why) { review.push({ company: v.company, name, title, dropped: why }); continue; }
        if (/^(Dr\.?|Mr|Ms|Mrs|Professor) /.test(name)) name = name.replace(/^(Mr|Ms|Mrs|Professor) /, '');
        name = name.replace(/-$/, '').replace(/,? (M\.D\.|Ph\.D\.|MD|PhD)(,? (M\.D\.|Ph\.D\.|MD|PhD))*$/, '').trim();
        title = title.replace(/[:;,]$/, '').replace(/, M\.Sc\. EE.*$/, '').replace(/^Ph\.D\., /, '').trim();
        if (name === name.toUpperCase()) name = name.toLowerCase().replace(/(^|[\s'’-])\S/g, (m) => m.toUpperCase());
        const k = name.toLowerCase().replace(/^dr\.? /, '').replace(/ [a-z]\. /, ' ');
        if (![...people.keys()].some((x) => x === k)) people.set(k, { name, title, source: url });
      }
    }
  }
  for (const [name, title] of ADD[v.company] ?? []) people.set(name.toLowerCase(), { name, title, source: Object.keys(v.pages)[0] });
  if (!people.size) continue;
  const host = new URL(v.site.startsWith('http') ? v.site : `https://${v.site}`).hostname;
  const tld = host.split('.').slice(-2).join('.');
  const country = r.country || CC[tld] || CC[host.split('.').pop()] || null;
  findings[id] = { company: v.company, country, people: [...people.values()] };
}
fs.writeFileSync(`${dir}/findings.json`, JSON.stringify(findings, null, 1));
fs.writeFileSync(`${dir}/review-dropped.json`, JSON.stringify(review, null, 1));
const n = Object.values(findings).reduce((s, f) => s + f.people.length, 0);
console.log('companies', Object.keys(findings).length, 'people', n, 'dropped', review.length, 'no country', Object.values(findings).filter((f) => !f.country).length);
