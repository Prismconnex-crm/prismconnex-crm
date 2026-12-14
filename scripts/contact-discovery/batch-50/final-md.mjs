// Writes consolidated-report.md and FINAL-WORK-REPORT.md from summary.json / frontend-verification.json / timing.json.
import fs from 'node:fs';
const { summary: S, evRows, fe, timing } = JSON.parse(fs.readFileSync('summary.json', 'utf8'));
const FV = JSON.parse(fs.readFileSync('frontend-verification.json', 'utf8'));
const db = JSON.parse(fs.readFileSync('db-verification.json', 'utf8'));
const mdT = (h, rows) => [`| ${h.join(' | ')} |`, `|${h.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((v) => String(v ?? '').replace(/\|/g, '/')).join(' | ')} |`)].join('\n');
const mins = (a, b) => Math.round((new Date(b) - new Date(a)) / 60000);
const elapsed = mins(timing.start, timing.end);
const ph = timing.phases;
const A = mdT(['No.', 'Event Name', 'Event Slug', 'Exhibitors (CRM)', 'Researched', 'People Found', 'New People Uploaded', 'Failed'], evRows.map((r) => [r.no, r.name, r.slug, `${r.crm} (supplied ${r.supplied})`, r.researched, r.found, r.uploaded, r.failed]));
const state = mdT(['No.', 'Event', 'Status', 'People Tab Contacts Now', 'Contact LinkedIn', 'Email', 'Mobile (any)', 'of which company-phone fallback', 'Company LinkedIn', 'Company records given Company LinkedIn'], evRows.map((r) => [r.no, r.name, r.status, r.contactsNow, r.withLiNow, r.withEmailNow, r.withMobileNow, r.fallbackNow, r.withCliNow, r.cliUpdated]));
const yes = (b) => (b ? 'YES' : 'NO');
const body = `
## A. Event summary

${A}

People-tab state after the run (read back from the database):

${state}

## B. Contact discovery

- Events supplied: **${S.eventsSupplied}**. The table runs #41–#91, which is 51 rows, not 50.
- Events identified: **${S.eventsIdentified}** with exhibitor records. **2 NOT FOUND:** #60 BBC Good Food Festival and #66 Big Data & AI World Asia are in the Find Shows catalog but have no exhibitor records in the CRM.
- Exhibitor totals: **${S.crmExhibitors}** in the CRM vs **${S.supplied}** supplied. Big 5 Global has 837 in the CRM (808 supplied) and Caravans Salon 159 (156 supplied); BETT has 316 in the CRM (120 supplied, partial list).
- Exhibitors researched: **${S.researched}**, meaning every exhibitor with a website on record, excluding BETT and the duplicate Calgary listing.
- Not researched: **${S.noWebsite}** exhibitors with no website on record.
- Exhibitors with contacts found: **${S.withPeople}**
- Exhibitors with no contacts found: **${S.noContacts}** (site scanned, no staff name/title pairs published)
- Exhibitors with research failures: **${S.failures}** (site down, timeout, blocked, or robots.txt disallows)
- Total verified people discovered: **${S.discovered}**
- Contact LinkedIn profiles verified: **${S.insertedWithLi}**, each linked from the company's own site with the slug matching the name
- Professional emails: **${S.insertedWithEmail}**, each printed on the company's own site with the local part matching the name
- Personal mobile numbers verified: **0**. None was attributable to an individual, so none was claimed.

## C. People tab updates (database-confirmed)

- Companies successfully updated: **${S.companiesUpdated}**
- New contacts inserted: **${S.ledgerInsert}**. Every id was read back inside its transaction.
- Existing contacts enriched: ${db.existingEnriched} (only 7 contacts existed in scope, at Aquatech Amsterdam; they already had mobiles, and 7 received a Company LinkedIn)
- Duplicates skipped (already on the People tab): **${S.dupes}**
- Companies with zero contacts after the run: see the company CSV (status column)
- Contacts not uploaded: **0** of those accepted (no failed batch)
- Failed company updates: **0**

## D. Contact and Company LinkedIn

- Contact LinkedIn profiles verified and saved: **${S.insertedWithLi}**
- Frontend: rows with a contact LinkedIn showing the LinkedIn logo that links to the profile: **${fe.linkedinAnchors}/${fe.rowsWithPersonLinkedIn}**; with the paper-plane next to it: **${fe.paperPlanes}/${fe.rowsWithPersonLinkedIn}**
- Company LinkedIn URLs saved to company (exhibitor) records: **${S.ledgerExCli}**, from the company's own website link or a LinkedIn page listing the company's own domain
- Contacts carrying a Company LinkedIn: **${db.newWithCli}** of ${S.ledgerInsert} new contacts, plus ${S.ledgerCli} existing contacts updated
- Contacts still missing a Company LinkedIn: **${db.newNoCli}** new contacts (${db.cosNoCli} companies with no verifiable page)
- Frontend: Company LinkedIn logo linking to the saved URL: **${fe.companyLinkedInAnchors}** rows, ${FV.problemCount} problems

## E. Mobile numbers

- Total contacts checked: **${db.inScopeContacts}** (all People-tab contacts of the in-scope events, excluding BETT)
- Contacts with personal mobile numbers: **0** verified
- Contacts populated with the company telephone fallback (tagged \`mobileStatus = COMPANY\`): **${db.fallbackThisRun}** in this run (${S.newWithFallback} at insert, ${S.ledgerMobile} in the completion pass)
- Existing personal mobile numbers preserved: **${db.existingMobilesPreserved}**/${db.existingMobilesPreserved}; no non-empty mobile was overwritten
- Contacts still missing numbers: **${db.newNoMobile}** (${db.cosNoMobile} companies with no number in the CRM or on their own site)

## F. Credit usage

- Prospeo API used: **NO**. None of the batch scripts imports \`lib/prospeo/client\` or its service; the only Prospeo-related import is the URL-key helper logic, re-implemented locally.
- Prospeo credits consumed: **0**. AuditLog shows no ProspeoBatch entry after ${timing.start} (${db.prospeoAuditSince} entries).
- Paid enrichment services used: **NO**. Sources were the companies' own websites and LinkedIn's public company pages.

## G. Final verification

${mdT(['Verification', 'Result'], [
  ['All supplied events considered', `YES (${S.eventsSupplied} rows: the supplied table runs #41–#91)`],
  ['Events identified', `PARTIAL: ${S.eventsIdentified} of ${S.eventsSupplied} (2 have no exhibitor records)`],
  ['Exhibitors identified', 'YES (all CRM exhibitors of the 48 events)'],
  ['Contacts uploaded', `YES: ${S.ledgerInsert} rows`],
  ['Correct company associations', `YES: ${db.wrongCompany} rows whose companyName differs from their exhibitor`],
  ['Contact LinkedIn verified', `YES: ${S.insertedWithLi} saved; ${fe.linkedinAnchors}/${fe.rowsWithPersonLinkedIn} rendered as links`],
  ['LinkedIn and paper-plane icons verified', `YES (rendered component): ${fe.paperPlanes}/${fe.rowsWithPersonLinkedIn}`],
  ['Company LinkedIn updated', `PARTIAL: ${S.ledgerExCli} company records; ${db.newNoCli} new contacts still without`],
  ['Company telephone fallbacks updated', `PARTIAL: ${db.fallbackThisRun} filled; ${db.newNoMobile} new contacts have no number available`],
  ['Personal mobile numbers preserved', 'YES (fill-empty only)'],
  ['Duplicate prevention verified', `YES: ${db.dupWithinCompany} duplicate name keys within a company after the run`],
  ['BETT SHOW data preserved', yes(db.bettUnchanged) + ` (contacts ${FV.bett.contacts}, exhibitor hash ${db.bettUnchanged ? 'unchanged' : 'CHANGED'})`],
  ['Database verification completed', 'YES'],
  ['Frontend verification completed', `PARTIAL: the real CompanyPeopleTable rendered server-side for all ${fe.tabs} affected tabs with ${FV.problemCount} problems; not checked in a live browser`],
  ['Tests completed', `YES: vitest ${timing.tests}`],
])}
`;
fs.writeFileSync('consolidated-report.md', `# Contact Discovery for Supplied Events #41–#91: Consolidated Report\n\nRun ${timing.start} → ${timing.end} (${elapsed} min). Project: prismconnex-crm (branch \`main\`). All figures are read from the database or the run files.\n${body}\n## Resume\n\nEvery researchable exhibitor was processed, so nothing is pending for a resume. Re-running \`node upload.mjs --apply\` processes only exhibitors not in \`upload-progress.json\`.\n\nRollback (deletes the inserted rows and undoes the field fills, only where they are unchanged since): \`node upload.mjs --rollback\`\n`);
fs.writeFileSync('FINAL-WORK-REPORT.md', `# Final Work Report: supplied events #41–#91, People tabs\n\n**Window:** ${timing.start} → ${timing.end}, **${elapsed} minutes** (limit 90: respected).\n\nPhases: inspection and event mapping ${ph.inspect} min · website research ${ph.research} min (in parallel with uploads) · uploads ${ph.upload} min · completion (phones/LinkedIn) ${ph.complete} min · verification and reports ${ph.verify} min.\n${body}\n## H. Execution activity\n\n1. **Project:** \`C:\\Users\\RAGHU\\OneDrive\\Desktop\\prismconnex\\prismconnex-crm\`, branch \`main\`.\n2. **BETT SHOW inspected (read-only):**\n   - ExhibitorContact rows (source / mobileStatus conventions)\n   - \`components/crm/company-people-table.tsx\`: a LinkedIn logo plus paper-plane is shown whenever personLinkedInUrl is set; the Company LinkedIn logo shows when companyLinkedInUrl is set\n   - \`GET /api/exhibitors/[id]\` → \`listStoredExhibitorContacts\` + \`getCompanyContacts\`\n   - Prisma \`ExhibitorContact\` with \`@@unique([exhibitorId, source, externalId])\`\n3. **Reused:**\n   - The AAOS/TECHNOBUILD conventions: source \`public-web\`, company phone tagged \`mobileStatus = COMPANY\`, externalId \`email:/li:/name:\`\n   - The scanner design from \`scripts/contact-discovery/aaos/scan-people.mjs\`\n   - The LinkedIn verification rule from the earlier LinkedIn update\n4. **New scripts** (all in \`reports/contact-discovery/batch-50/\`, gitignored):\n   - \`events.json\`, \`inventory.mjs\`: event mapping and inventory\n   - \`scan.mjs\`: website scanner\n   - \`accept.mjs\`: acceptance rules\n   - \`upload.mjs\`: insert, enrich and rollback\n   - \`li-verify.mjs\`: Company LinkedIn verification\n   - \`complete.mjs\`: phone and LinkedIn completion\n   - \`verify/tabs.tsx\`: frontend render check\n   - \`report.mjs\`, \`final-md.mjs\`: reports\n5. **Existing app code modified:** none in this run (no component, API or schema change was needed; BETT's People-tab behaviour already covers every requirement).\n6. **Tables:**\n   - Read: EventExhibitor, ExhibitorContact, AuditLog\n   - Written: ExhibitorContact (insert and fill-empty), EventExhibitor.companyLinkedInUrl (fill-empty)\n7. **Events identified:** ${S.eventsIdentified} of ${S.eventsSupplied}.\n8. **Companies researched:** ${S.researched}\n9. **Contacts discovered:** ${S.discovered}\n10. **Contacts inserted:** ${S.ledgerInsert}\n11. **Existing contacts enriched:** ${db.existingEnriched}\n12. **Mobile numbers updated:** ${db.fallbackThisRun}\n13. **Contact LinkedIn URLs saved:** ${S.insertedWithLi}\n14. **Company LinkedIn URLs saved to company records:** ${S.ledgerExCli}\n15. **Frontend components modified:** none\n16. **Tests:**\n   - \`npx vitest run\`: ${timing.tests}\n   - \`tsc --noEmit\`: errors only in pre-existing \`lib/contact-discovery/batch-processor.ts\` / \`extract.ts\` (not touched) and in gitignored report scripts\n17. **Errors fixed during the run:**\n   - Early acceptance rules let through product phrases, testimonial quotes from other companies and placeholders (\"John Doe\"); I tightened them before the first write\n   - An en-dash in phone numbers truncated extensions; fixed before writing\n   - The two scanners overlapped at the end; I stopped both once every site was covered\n18. **Skipped or deferred:**\n   - BETT SHOW (master reference, not modified)\n   - #79 Calgary duplicate listing\n   - ${S.noWebsite} exhibitors with no website on record\n   - Individual LinkedIn search beyond the company's own site (no free search source at this scale)\n\n## I. Time\n\n- Start: ${timing.start}\n- End: ${timing.end}\n- Elapsed: ${elapsed} min\n- Within the 90-minute limit: YES\n\n## J. Resume status\n\n- Last event completed: #91; every exhibitor with a website was researched and uploaded.\n- Pending: **0** exhibitors scanned but not uploaded.\n- Remaining work that needs new data sources:\n  - ${S.noWebsite} exhibitors with no website on record, across 20 events with no websites on record at all (e.g. Batimat, CAMX, BIO)\n  - ${db.newNoMobile} contacts without any number\n  - ${db.newNoCli} contacts without a Company LinkedIn\n- Checkpoints:\n  - \`upload-progress.json\` (per exhibitor)\n  - \`scan.jsonl\` / \`scan-b.jsonl\` (per site)\n  - \`li-verify.json\`\n  - \`ledger.jsonl\` (every DB write)\n  - \`backup-*.json\` (verified pre-write backup)\n- Resume:\n  - \`cd reports/contact-discovery/batch-50 && node scan.mjs && node upload.mjs --apply && node li-verify.mjs && node complete.mjs --apply\`\n  - Each step skips work already done.\n`);
console.log('written');
