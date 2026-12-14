// contacts.json (parsed from Batch_1_Employee_Contacts.pdf) + db-exhibitors.json → plan.json, one entry per exhibitor:
// the exhibitor's company number (CRM record, else the number the PDF prints for the company — identical wherever both
// exist), its Company LinkedIn on record (the PDF has none), and its employees.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/batch-1-pdf';
const contacts = JSON.parse(fs.readFileSync(`${dir}/contacts.json`, 'utf8'));
const db = JSON.parse(fs.readFileSync(`${dir}/db-exhibitors.json`, 'utf8'));
export const EVENTS = {
  'DTS Dental Technology Showcase': 'dts-dental-technology-showcase-birmingham-2027-05-14',
  'Aquatech Amsterdam': 'aquatech-amsterdam-amsterdam-2027-03-09',
  'Pumps & Valves Zurich': 'pumps-and-valves-zurich-zurich-2027-12-01',
  'KBIS Las Vegas': 'kbis-kitchen-and-bath-industry-show-las-vegas-nv-2027-02-02',
  'HD Expo Las Vegas': 'hd-expo-conference-las-vegas-nv-2027-05-04',
};
// The same number as printed, written in international form (country code added to national numbers; a national
// trunk "0" after the country code dropped). Digits are otherwise unchanged.
const INTL = {
  '+441483342138': '+44 1483 342138', '+441535656999': '+44 1535 656999', '+441613020568': '+44 161 302 0568', '+4403301659501': '+44 330 165 9501',
  '0080002255734': '+800 0225 5734', '01283585955': '+44 1283 585955', '+390399371187': '+39 039 937 1187', '+1 715 693 2111': '+1 715-693-2111',
  '+41618530909': '+41 61 853 09 09', '031 744 00 00': '+41 31 744 00 00', '0041799356095': '+41 79 935 60 95', '+41618361530': '+41 61 836 15 30',
  '062 752 20 84': '+41 62 752 20 84', '+41 61 467 9038': '+41 61 467 90 38', '+423 373 9700': '+423 373 97 00', '+49 (0)2331 904-0': '+49 2331 904-0',
  '+41717474933': '+41 71 747 49 33', '+41 (0) 62 85500 00': '+41 62 855 00 00', '+41566227733': '+41 56 622 77 33', '+41448706111': '+41 44 870 61 11',
  '+41527622242': '+41 52 762 22 42', '+49 5673 999-00': '+49 5673 999-00', '+41564197100': '+41 56 419 71 00', '+41 61 836 8020': '+41 61 836 80 20',
  '+41 62 866 1688': '+41 62 866 16 88', '+41619751010': '+41 61 975 10 10', '1-888-232-9303': '+1 888-232-9303', '800-529-1218': '+1 800-529-1218',
  '+13462751515': '+1 346-275-1515', '+15169315550': '+1 516-931-5550', '1636.787.0000': '+1 636-787-0000', '(305) 306-3204': '+1 305-306-3204',
  '(800) 323-4349': '+1 800-323-4349', '+32 89 61 27 50': '+32 89 61 27 50',
};
// Rows the PDF lists as "employees" that are department inboxes, not people.
const NOT_PEOPLE = new Set([422, 423]);
const plan = {};
for (const c of contacts) {
  const slug = EVENTS[c.event];
  const ex = db[slug].filter((x) => x.companyName === c.group);
  if (ex.length !== 1) throw new Error(`#${c.n} ${c.group}: ${ex.length} exhibitor matches in ${slug}`);
  const x = ex[0];
  const e = (plan[x.id] ??= {
    event: c.event, eventSlug: slug, exhibitorId: x.id, companyName: x.companyName, website: x.websiteUrl,
    companyPhone: null, companyPhoneSource: null, companyLinkedInUrl: x.companyLinkedInUrl ?? null,
    companyLinkedInSource: x.companyLinkedInUrl ? 'CRM exhibitor record (LinkedIn page lists the exhibitor website)' : 'none in CRM record or PDF',
    contacts: [], excluded: [],
  });
  const raw = x.phone ?? c.phone;
  if (raw && !e.companyPhone) {
    if (!INTL[raw]) throw new Error(`no international form for ${raw}`);
    e.companyPhone = INTL[raw];
    e.companyPhoneSource = x.phone ? (c.phone && c.phone !== x.phone ? `CRM record (PDF shows ${c.phone})` : 'CRM exhibitor record; same number in the PDF') : 'PDF (company website business phone)';
  }
  if (NOT_PEOPLE.has(c.n)) { e.excluded.push({ n: c.n, name: c.name, email: c.email, why: 'department inbox, not a person' }); continue; }
  e.contacts.push({ n: c.n, fullName: c.name, jobTitle: c.title, email: c.email, personLinkedInUrl: c.linkedin, country: c.country ?? x.country ?? null, sourceUrl: c.source, pdfPhone: c.phone });
}
fs.writeFileSync(`${dir}/plan.json`, JSON.stringify(plan, null, 1));
const v = Object.values(plan);
console.log({ exhibitors: v.length, contacts: v.reduce((s, e) => s + e.contacts.length, 0), excluded: v.reduce((s, e) => s + e.excluded.length, 0), withPhone: v.filter((e) => e.companyPhone).length, withLinkedIn: v.filter((e) => e.companyLinkedInUrl).length });
