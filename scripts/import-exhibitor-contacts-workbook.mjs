/**
 * Import one workbook that holds contacts for SEVERAL exhibitors (one row per
 * person, a "Company Name" column saying whose they are) into one
 * data/company-contacts/<key>.json per company — the same files the
 * single-company importer (import-company-contacts-xlsx.mjs) writes, which
 * back the People tab of each exhibitor profile.
 *
 *   node scripts/import-exhibitor-contacts-workbook.mjs <workbook.xlsx> <mapping.json> [--sheet "All Contacts"] [--dry-run]
 *
 * <mapping.json> (see scripts/contact-imports/) lists, per company, the exact
 * "Company Name" text used in the sheet, the contact-file key to write, and
 * the EventExhibitor id the file belongs to:
 *
 *   { "event": "...", "companies": [
 *       { "sheetName": "Demcon", "key": "demcon-aeb", "exhibitorId": "28b4…", "crmName": "Demcon" } ] }
 *
 * Optional mapping keys for exports whose header labels do not match the data:
 *   "columns": { "country": "H", "city": "I", "companySize": null }  — field → column letter (null = ignore)
 *   "statusColumn": "G"  — a column that may hold "No email" / "No mobile" when the status cells are blank
 * Cells that merely repeat the row's own name, company or job title are dropped.
 *
 * Rows are routed by an exact (case/space-insensitive) Company Name match only;
 * a row naming a company that is not in the mapping, or a mapped company with
 * no rows, fails the run — nothing is written — so no contact is silently
 * dropped or filed under the wrong company.
 *
 * Kept as in the sheet: name, company, job title, email/mobile status, company
 * size, industry, seniority, Sl.No (rows are written in Sl.No order, which is
 * the People-tab order). Export placeholders ("-", "No email", "Reveal
 * mobile"…) are never stored as a value. Email, mobile and LinkedIn URLs are
 * written only when the sheet has a real one.
 *
 * Country/City: Prospeo exports in this shape often shift the two columns
 * (Country "Enschede", City "Netherlands"). Whichever of the two cells is a
 * country name (per COUNTRIES_BY_ISO in lib/find-shows/country-resolution.ts)
 * becomes the country, the other the city; when neither is a known country the
 * cells are kept exactly as given. Every swap is listed in the run output.
 *
 * After writing, register each file in lib/companies/company-contacts.ts
 * (CONTACT_FILES, EXHIBITOR_ID_FALLBACKS, ALWAYS_SHOW_CONTACT_ICONS) — the run
 * output prints the keys.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const PLACEHOLDERS = new Set([
  '', '-', 'no email', 'no mobile', 'no phone', 'reveal email', 'reveal mobile', 'reveal phone',
  'not revealed', 'not available', 'n/a', 'na', 'null', 'none', 'unknown',
]);

const HEADER_ALIASES = {
  slNo: ['sl.no', 'sl no', 'sl. no', 's.no', 'serial no'],
  fullName: ['person name', 'full name', 'name', 'contact name'],
  company: ['company name', 'company'],
  jobTitle: ['job title', 'title', 'designation'],
  email: ['email', 'email address'],
  emailStatus: ['email status'],
  mobile: ['mobile', 'mobile number', 'phone', 'phone number'],
  mobileStatus: ['mobile status'],
  country: ['country', 'person country'],
  city: ['city', 'person city'],
  companySize: ['company size', 'employees'],
  industry: ['industry'],
  seniority: ['seniority'],
  personLinkedInUrl: ['contact linkedin', 'contact linkedin url', 'person linkedin url', 'linkedin url', 'linkedin'],
  companyLinkedInUrl: ['company linkedin', 'company linkedin url'],
};

const decodeXml = (value) =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const textOf = (xml) => [...xml.matchAll(/<t[^>]*>(.*?)<\/t>/gs)].map((t) => t[1]).join('');
const norm = (value) => (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** All rows of the named sheet (default: the first) as arrays of cell strings. */
function readSheet(xlsxPath, sheetName) {
  const dir = mkdtempSync(join(tmpdir(), 'contacts-workbook-'));
  try {
    // `unzip` ships with Git for Windows, which this repo already requires.
    execFileSync('unzip', ['-o', '-q', xlsxPath, '-d', dir]);
    const read = (path) => readFileSync(join(dir, path), 'utf8');
    let shared = [];
    try {
      shared = [...read('xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)].map((m) => decodeXml(textOf(m[1])));
    } catch {}
    const sheets = [...read('xl/workbook.xml').matchAll(/<sheet [^>]*?name="([^"]*)"[^>]*?r:id="([^"]*)"/g)].map(
      (m) => ({ name: decodeXml(m[1]), rid: m[2] })
    );
    const sheet = sheetName ? sheets.find((s) => norm(s.name) === norm(sheetName)) : sheets[0];
    if (!sheet) throw new Error(`Sheet "${sheetName}" not found. Sheets: ${sheets.map((s) => s.name).join(', ')}`);
    const rels = read('xl/_rels/workbook.xml.rels');
    const rel = [...rels.matchAll(/<Relationship [^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${sheet.rid}"`));
    const target = rel.match(/Target="([^"]*)"/)[1].replace(/^\/?xl\//, '');
    const rows = [];
    for (const row of read(join('xl', target)).matchAll(/<row[^>]*>(.*?)<\/row>/gs)) {
      const cells = [];
      for (const cell of row[1].matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
        const column = cell[1].match(/r="([A-Z]+)\d+"/)[1];
        const index = [...column].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const type = cell[1].match(/t="([^"]*)"/)?.[1];
        const body = cell[2] ?? '';
        const v = body.match(/<v>(.*?)<\/v>/s)?.[1];
        cells[index] = type === 's' ? shared[Number(v)] : type === 'inlineStr' ? decodeXml(textOf(body)) : v != null ? decodeXml(v) : '';
      }
      rows.push(Array.from(cells, (c) => c ?? ''));
    }
    return { name: sheet.name, rows };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Country names from the app's single country table, plus common aliases. */
function loadCountryNames() {
  const source = readFileSync(join(ROOT, 'lib', 'find-shows', 'country-resolution.ts'), 'utf8');
  const block = source.slice(source.indexOf('COUNTRIES_BY_ISO'));
  const names = new Set([...block.matchAll(/name:\s*'([^']+)'/g)].map((m) => norm(m[1])));
  for (const alias of ['united kingdom', 'uk', 'united states', 'usa', 'the netherlands', 'russia', 'turkey', 'türkiye']) {
    names.add(alias);
  }
  return names;
}

const clean = (value) => {
  if (value == null) return null;
  // Only ASCII whitespace/NBSP is collapsed: a Japanese ideographic space
  // (U+3000) inside a name or title is part of the text and is kept.
  const trimmed = String(value).replace(/[ \t\r\n ]+/g, ' ').replace(/^[ ]+|[ ]+$/g, '');
  return PLACEHOLDERS.has(trimmed.toLowerCase()) ? null : trimmed;
};
/** Statuses are kept verbatim (blank → null); the table shows "-" for anything but VERIFIED. */
const status = (value) => (value == null || !String(value).trim() ? null : String(value).trim());

function main() {
  const args = process.argv.slice(2);
  const take = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args.splice(i, 2)[1] : null;
  };
  const sheetName = take('--sheet');
  const dryIndex = args.indexOf('--dry-run');
  const dryRun = dryIndex >= 0 && !!args.splice(dryIndex, 1);
  const [xlsxPath, mappingPath] = args;
  if (!xlsxPath || !mappingPath) {
    console.error('Usage: node scripts/import-exhibitor-contacts-workbook.mjs <workbook.xlsx> <mapping.json> [--sheet <name>] [--dry-run]');
    process.exit(1);
  }

  const mapping = JSON.parse(readFileSync(mappingPath, 'utf8'));
  const byName = new Map(mapping.companies.map((c) => [norm(c.sheetName), c]));
  const countries = loadCountryNames();

  const { name: usedSheet, rows } = readSheet(xlsxPath, sheetName);
  const [header, ...body] = rows;
  const columnFor = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = header.findIndex((label) => aliases.includes(norm(label)));
    if (index >= 0) columnFor[field] = index;
  }
  // Exports whose header labels do not match the data (KUK_NCAB_Contacts.xlsx: the
  // "City" column holds the country) name the real column per field by letter;
  // null drops a field the sheet does not actually carry.
  for (const [field, letter] of Object.entries(mapping.columns ?? {})) {
    if (!(field in HEADER_ALIASES)) throw new Error(`Unknown field "${field}" in mapping.columns`);
    if (letter == null) delete columnFor[field];
    else columnFor[field] = [...letter.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  }
  // A column that may carry "No email" / "No mobile" (sometimes run together)
  // when the status columns themselves are blank.
  const statusColumn =
    mapping.statusColumn != null
      ? [...mapping.statusColumn.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
      : null;
  for (const required of ['fullName', 'company']) {
    if (columnFor[required] == null) throw new Error(`No "${required}" column in sheet "${usedSheet}".`);
  }

  const grouped = new Map(mapping.companies.map((c) => [c.key, []]));
  const unmatched = [];
  const swaps = [];
  let blankRows = 0;
  for (const cells of body) {
    const raw = (field) => (columnFor[field] == null ? null : cells[columnFor[field]]);
    const fullName = clean(raw('fullName'));
    if (!fullName && !clean(raw('company'))) {
      blankRows += 1;
      continue;
    }
    const company = byName.get(norm(raw('company')));
    if (!company || !fullName) {
      unmatched.push(`Sl.No ${raw('slNo') ?? '?'}: ${fullName ?? '(no name)'} — "${raw('company') ?? ''}"`);
      continue;
    }
    // Some export rows echo the person's own name/company/title into later
    // columns (City "Phoenix Contact USA", Industry = the job title). Such a
    // cell says nothing about that field, so it is dropped, never displayed.
    // Only city / company size / industry are checked: a seniority of
    // "Manager" next to the job title "manager" is legitimate.
    const echoes = new Set([fullName, raw('company'), raw('jobTitle')].map(norm).filter(Boolean));
    const ECHO_CHECKED = new Set(['city', 'companySize', 'industry']);
    const field = (name) => {
      const value = clean(raw(name));
      return value != null && ECHO_CHECKED.has(name) && echoes.has(norm(value)) ? null : value;
    };
    const extraStatus = statusColumn != null ? norm(cells[statusColumn]) : '';
    let emailStatus = status(raw('emailStatus'));
    let mobileStatus = status(raw('mobileStatus'));
    if (!emailStatus && extraStatus.includes('no email')) emailStatus = 'No email';
    if (!mobileStatus && extraStatus.includes('no mobile')) mobileStatus = 'No mobile';
    let country = field('country');
    let city = field('city');
    if (city && countries.has(norm(city)) && !(country && countries.has(norm(country)))) {
      swaps.push(`${company.key} Sl.No ${raw('slNo')}: Country "${country ?? ''}" / City "${city}"`);
      [country, city] = [city, country];
    }
    const size = field('companySize');
    const linkedIn = clean(raw('personLinkedInUrl'));
    const companyLinkedIn = clean(raw('companyLinkedInUrl'));
    grouped.get(company.key).push({
      slNo: clean(raw('slNo')) != null ? Number(clean(raw('slNo'))) : null,
      fullName,
      company: clean(raw('company')),
      jobTitle: clean(raw('jobTitle')),
      email: clean(raw('email')),
      mobile: clean(raw('mobile')),
      country,
      personLinkedInUrl: linkedIn && /linkedin\.com\//i.test(linkedIn) ? linkedIn : null,
      companyLinkedInUrl: companyLinkedIn && /linkedin\.com\//i.test(companyLinkedIn) ? companyLinkedIn : null,
      emailStatus,
      mobileStatus,
      city,
      companySize: size != null && /^\d+$/.test(size) ? Number(size) : size,
      industry: field('industry'),
      seniority: field('seniority'),
    });
  }

  const empty = mapping.companies.filter((c) => grouped.get(c.key).length === 0);
  if (unmatched.length || empty.length) {
    for (const row of unmatched) console.error(`UNMATCHED ROW  ${row}`);
    for (const c of empty) console.error(`NO ROWS FOR    ${c.sheetName}`);
    console.error('Nothing written: fix the mapping so every row has exactly one company.');
    process.exit(2);
  }

  const outDir = join(ROOT, 'data', 'company-contacts');
  mkdirSync(outDir, { recursive: true });
  let total = 0;
  console.log(`Sheet "${usedSheet}": ${body.length} rows (${blankRows} blank)`);
  for (const company of mapping.companies) {
    const contacts = grouped.get(company.key).sort((a, b) => (a.slNo ?? Infinity) - (b.slNo ?? Infinity));
    total += contacts.length;
    const file = {
      domain: company.key,
      source: `${basename(xlsxPath)} — ${mapping.event} — ${company.crmName ?? company.sheetName} (EventExhibitor ${company.exhibitorId})`,
      contacts,
    };
    if (!dryRun) writeFileSync(join(outDir, `${company.key}.json`), JSON.stringify(file, null, 2) + '\n', 'utf8');
    console.log(`  ${String(contacts.length).padStart(4)}  ${company.sheetName}  →  ${company.key}.json`);
  }
  console.log(`Total contacts: ${total}`);
  console.log(`Country/City swapped: ${swaps.length}`);
  for (const swap of swaps) console.log(`  ${swap}`);
  console.log(dryRun ? 'Dry run — nothing written.' : `Wrote ${mapping.companies.length} files to ${outDir}`);
}

main();
