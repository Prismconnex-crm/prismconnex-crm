import fs from 'node:fs';
const v = JSON.parse(fs.readFileSync('verification.json', 'utf8'));
const cell = (x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const comps = v.companies.sort((a, b) => a.event.localeCompare(b.event, undefined, { numeric: true }) || a.company.localeCompare(b.company));
fs.writeFileSync('company-wise-summary.csv', '﻿' + [['Sl. No.', 'Event', 'Company', 'Exhibitor ID', 'Batch-50 Contacts Checked', 'Inserted in Batch-50', 'Existing Contacts Enriched in Batch-50', 'Rows on People Tab', 'With Contact LinkedIn URL (linked logo)', 'Without URL (logo shown, not clickable)', 'LinkedIn Logo Shown', 'Paper-plane Shown', 'Problems', 'Status'],
  ...comps.map((c, i) => [i + 1, c.event, c.company, c.exhibitorId, c.batchContacts, c.inserted, c.enrichedExisting, c.tabRows, c.validLinkedIn, c.withoutLinkedIn, c.linkedInIconShown, c.paperPlaneShown, c.problems, c.status])].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n');
const ev = new Map(); for (const c of comps) { const e = ev.get(c.event) ?? { event: c.event, companies: 0, contacts: 0, valid: 0, li: 0, plane: 0, none: 0, problems: 0 }; e.companies++; e.contacts += c.batchContacts; e.valid += c.validLinkedIn; e.li += c.linkedInIconShown; e.plane += c.paperPlaneShown; e.none += c.withoutLinkedIn; e.problems += c.problems; ev.set(c.event, e); }
const t = (h, r) => [`| ${h.join(' | ')} |`, `|${h.map(() => '---').join('|')}|`, ...r.map((x) => `| ${x.map((y) => String(y ?? '').replace(/\|/g, '/')).join(' | ')} |`)].join('\n');
const ok = (b) => (b ? '**identical**' : '**DIFFERENT**');
const md = `# Contact LinkedIn and Paper-Plane: All Batch-50 Contacts, Final Report

Verified ${v.at}.

## Scope reconciliation: why 1,885

| Source | Count |
|---|---:|
| Contacts found by Batch-50 (report figure) | 1,883 = 1,878 net new + 5 already in the CRM (skipped, not re-inserted) |
| Inserted (ledger \`insert\` ops) | 1,924 |
| Removed as bad rows by the cleanup | −46 |
| **Net new contacts inserted, still in the CRM** | **${v.inserted}** |
| Pre-existing contacts Batch-50 updated (Company LinkedIn added; ledger \`contact-*\` ops on non-batch rows), all 7 at AHLSTROM, Aquatech Amsterdam | ${v.enrichedExisting} |
| **Total contacts in scope** | **${v.checked}** |

The 1,885 is the set of exact contact IDs in \`reports/contact-discovery/batch-50/ledger.jsonl\` that Batch-50 inserted or changed and that still exist. On the 20 affected events, the People tabs hold exactly these ${v.tabRows} rows and nothing else. No older baseline, contact-file or directory contacts exist there (checked against the full People-tab audit, \`reports/people-tab/audit/audit.json\`).

## What was changed

- **\`lib/companies/company-contacts.ts\`:** the 20 Batch-50 event slugs were added to \`ALWAYS_SHOW_CONTACT_ICONS_EVENTS\`. This is the existing event-level 4MATRIX icon rule that TECHNOBUILD and AAOS already use. It uses no company names or per-company code.
- **\`tests/integration/company-contacts.test.ts\`:** one test added. The rule covers the Batch-50 events and nothing else.
- **No other code, schema or data was changed.** \`CompanyPeopleTable\` and the 4MATRIX icons are reused unchanged.

## How each contact now renders (identical to 4MATRIX)

- **With a LinkedIn URL:** the LinkedIn logo is a link to exactly the saved URL, opening in a new tab. The paper-plane sits beside it.
- **Without a URL:** the same LinkedIn logo, in the same box and the same \`#0A66C2\` colour, is shown as a non-clickable \`span\`. It has no href and its tooltip reads "No LinkedIn profile available for …". The paper-plane sits beside it, also non-clickable. No URL is guessed, stored or linked.
- **The LinkedIn logo is never highlighted conditionally.** Only the cursor differs (pointer when linked, default when not), exactly as on 4MATRIX.
- **The paper-plane** matches 4MATRIX's own: a non-clickable \`${v.reference.planeTag}\`, because no messaging link is stored for 4MATRIX's contacts either.
- **Persistence:** the rule is decided server-side per exhibitor's event in \`GET /api/exhibitors/[id]\`, so it holds after refresh and on every navigation. The People table has no sorting, filtering or pagination that could drop it.

## Results

| # | Item | Value |
|---|---|---:|
| 1 | Latest-batch events checked | ${v.events} |
| 2 | Affected companies checked | ${v.companies} |
| 3 | People tabs checked (real API route + real component) | ${v.tabs} (${v.tabRows} rows) |
| 4 | Contacts checked | ${v.checked} |
| 5 | Contacts with a valid Contact LinkedIn URL | ${v.valid} |
| 6 | Contacts showing the LinkedIn logo | ${v.liShown + v.liInert} (${v.liShown} linked + ${v.liInert} non-clickable) |
| 7 | Contacts showing the paper-plane logo | ${v.planeShown} |
| 8 | Contacts without a LinkedIn URL (both icons shown, non-clickable) | ${v.noUrl} |
| 9 | Skipped contacts | ${v.issues.length} |

## 10. Event-wise status

${t(['Event', 'Companies', 'Contacts', 'With URL', 'Without URL', 'LinkedIn logo', 'Paper-plane', 'Status'], [...ev.values()].map((e) => [e.event, e.companies, e.contacts, e.valid, e.none, e.li, e.plane, e.problems ? 'ISSUES' : 'COMPLETE']))}

## 11. Company-wise status

All ${v.companies} companies are in \`company-wise-summary.csv\`: ${comps.filter((c) => !c.problems).length} COMPLETE, ${comps.filter((c) => c.problems).length} with issues.

## 12. Files modified

- \`lib/companies/company-contacts.ts\`: 20 event slugs added to the icon rule.
- \`tests/integration/company-contacts.test.ts\`: one test added.
- Verification tooling (gitignored, under \`reports/contact-linkedin-ui/batch-50/\`): \`verify.tsx\`, \`run.mjs\`, \`session-stub.ts\`, \`report.mjs\`, \`verification.json\`. The earlier run is kept as \`verification-before-change.json\`.

## 13. Tests

- \`npx vitest run\`: 1,841 passed, 1 skipped
- \`next lint\` on the changed files and the People-tab component: no warnings or errors
- \`tsc --noEmit\`: no errors in the changed files. The pre-existing errors in \`lib/contact-discovery/batch-processor.ts\`, \`extract.ts\` and gitignored report scripts remain.

## 14–15. Data protection

- **Batch-50 contact rows:** a hash of all ${v.checked} rows before and after is ${ok(v.before.scope === v.after.scope)}. The ExhibitorContact total is ${v.before.total} → ${v.after.total}. There are ${v.dupes} duplicate contacts.
- **BETT:** a hash of every BETT contact row is ${ok(v.before.bett === v.after.bett)}. BETT's event is not in the rule list, so 4MATRIX still renders through its own existing rule (reference cell checked in this run).
- **No database writes:** no insert, update or delete was run, and no schema change was made. No placeholder or fake URL was stored, and no contact discovery, Prospeo or paid API was used. Older batches are untouched.

## 16. Outstanding issues

${v.issues.length ? v.issues.map((i) => `- ${i}`).join('\n') : '- None from verification.'}
- The paper-plane is non-clickable for every contact, exactly as on 4MATRIX. Making it act, e.g. a mailto link for contacts with an email, would change 4MATRIX too and was not requested.
- The check renders the real API route and component server-side; it was not run in a live browser session.
- The application code changes are uncommitted, along with the earlier TECHNOBUILD/AAOS change to the same files.
`;
fs.writeFileSync('FINAL-CONTACT-LINKEDIN-UPDATE-REPORT.md', md);
console.log('written', comps.length);
