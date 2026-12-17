/**
 * Stores AB Studios' contacts (BETT Show 2027, stand SM80) as CompanyContact rows, so the exhibitor profile's
 * People tab shows them in the contacts table (lib/exhibitors/exhibitor-contacts.ts: AB_STUDIOS_EXHIBITOR).
 *
 * Source of truth: "AB Studios.xlsx" (columns Full Name, Company, Job Title, Email, Mobile, Country, City,
 * Company Size, Industry, Seniority), copied below as it was on 2026-11-18. Mapping:
 *   Full Name -> fullName, Job Title -> jobTitle, Email -> email, Mobile -> phone, Country -> location
 *   (the table's Country column, as for 4Matrix). The sheet's Company cell reads "Studios" (truncated): the
 *   table's Company column comes from the exhibitor row ("AB Studios"), so it is not stored. The sheet has no
 *   LinkedIn, email or mobile values ("No mobile" is a placeholder), so those stay empty — nothing is invented.
 *   Contact LinkedIn for Zoe Kurtz and the Company LinkedIn come from the exhibitor's own directory record.
 *
 * Idempotent: upsert on the existing unique (companyId, fullName), so re-running never duplicates a contact.
 * Touches only AB Studios' DiscoveryCompany id, which it checks first.
 *
 *   node scripts/exhibitors/import-ab-studios-contacts.mjs           # dry run: prints what it would write
 *   node scripts/exhibitors/import-ab-studios-contacts.mjs --write   # writes
 */
import { PrismaClient } from '@prisma/client';

const COMPANY_ID = 'cmumdytncwux0j5cdbf97owgf'; // DiscoveryCompany "AB Studios", abstudios.com
const COMPANY_DOMAIN = 'abstudios.com';

// [Full Name, Job Title, Email, Mobile, Country] — from AB Studios.xlsx, in sheet order.
const SHEET = [
  ['Zoe Kurtz', 'Director of Sales and Marketing', '', '', 'United States'],
  ['Andrew Willett', 'Strategic Partnerships', '', '', 'United States'],
  ['Brian Heaton', 'President', '', '', 'United States'],
  ['Nia Ricks', 'Content & Quality Assurance Specialist', '', '', 'United States'],
  ['Sean Schleifer', 'Innovative Media Producer', '', '', 'United States'],
  ['Elizabeth Lecompte', 'Director of Product', '', '', 'United States'],
  ['Ryan Varela', 'Customer Success', '', '', 'United States'],
  ['Rt Ferrell', 'Director of Creative Content', '', 'No mobile', 'United States'],
  ['Chelsea Young', 'Instructional Designer', '', '', 'United States'],
];

const PLACEHOLDERS = new Set(['no mobile', 'no email', 'n/a', 'na', '-', 'none']);
const clean = (value) => {
  const trimmed = String(value ?? '').trim();
  return trimmed && !PLACEHOLDERS.has(trimmed.toLowerCase()) ? trimmed : null;
};
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export const AB_STUDIOS_CONTACTS = SHEET.map(([fullName, jobTitle, email, mobile, country]) => ({
  id: `cc_abstudios_${slug(fullName)}`,
  companyId: COMPANY_ID,
  fullName: fullName.trim(),
  jobTitle: clean(jobTitle),
  email: clean(email),
  phone: clean(mobile),
  location: clean(country),
  linkedinUrl: null,
  source: 'excel',
}));

async function main() {
  const write = process.argv.includes('--write');
  const names = new Set(AB_STUDIOS_CONTACTS.map((c) => c.fullName.toLowerCase()));
  if (names.size !== AB_STUDIOS_CONTACTS.length) throw new Error('Duplicate names in the sheet copy.');

  try {
    process.loadEnvFile('.env');
  } catch {
    /* DATABASE_URL may already be in the environment */
  }
  const prisma = new PrismaClient();
  try {
    const [company] = await prisma.$queryRawUnsafe(
      'SELECT id, name, domain FROM "DiscoveryCompany" WHERE id = $1',
      COMPANY_ID
    );
    if (!company || company.domain?.toLowerCase() !== COMPANY_DOMAIN) {
      throw new Error(`DiscoveryCompany ${COMPANY_ID} is not ${COMPANY_DOMAIN}: ${JSON.stringify(company)}`);
    }

    for (const contact of AB_STUDIOS_CONTACTS) {
      const { id, companyId, fullName, ...fields } = contact;
      if (!write) {
        console.log('[dry run]', fullName, fields);
        continue;
      }
      await prisma.companyContact.upsert({
        where: { companyId_fullName: { companyId, fullName } },
        create: contact,
        update: fields,
      });
    }

    const stored = await prisma.companyContact.count({ where: { companyId: COMPANY_ID } });
    console.log(`${write ? 'Upserted' : 'Would upsert'} ${AB_STUDIOS_CONTACTS.length} contacts; ${stored} stored for ${company.name}.`);
  } finally {
    await prisma.$disconnect();
  }
}

// Run only as a script, so a test can import AB_STUDIOS_CONTACTS without touching the database.
if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/exhibitors/import-ab-studios-contacts.mjs')) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
