// Decide, per AAOS exhibitor, the official company phone (shared number, never a personal mobile) and the verified
// Company LinkedIn URL, with evidence. Writes reports/contact-discovery/aaos/completion-plan.json (read by complete.ts).
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const scan = JSON.parse(fs.readFileSync(`${dir}/people-scan.json`, 'utf8'));
const li = JSON.parse(fs.readFileSync(`${dir}/linkedin-verify.json`, 'utf8'));

// Main company number chosen by hand from the exhibitor's own website (tel: links / contact page) — the HQ or main
// line, not a product hotline or a person. Keyed by exhibitor name; "dir" = the event directory's number is used.
const PHONE = {
  '3D-Side': ['+32 10 81 35 38', 'site'], 'Abyrx, INC.': ['+1 855-475-9175', 'site: /contact.asp'], 'Artisan Medical Displays, LLC': ['+1 616-748-8950', 'site: /contact/'],
  'Atlantic Health System': ['+1 844-343-3540', 'dir'], 'Axial3D': ['+44 28 9018 3590', 'site (Belfast HQ)'], 'AxoGen, Inc.': ['+1 386-462-6880', 'dir'],
  'Bone Solutions Inc.': ['+1 817-809-8850', 'dir'], 'CeramTec GmbH': ['+49 7153 611-0', 'dir'], 'Breg': ['+1 800-321-0607', 'dir'],
  'Dominion Surgical': ['+1 800-518-8230', 'site'], 'Curonix': ['+1 800-965-5134', 'dir'], 'DaisyBill': ['+1 646-847-7711', 'site: /contact'],
  'Evergen': ['+1 386-418-8888', 'site'], 'Elos Medtech': ['+1 901-323-6699', 'site: /contact/ (Elos Medtech US)'], 'Globus Medical': ['+1 610-930-1800', 'site'],
  'Gsell Medical Plastics AG': ['+41 56 675 40 40', 'dir'], 'Induce Biologics USA': ['+1 888-864-4906', 'dir'],
  'FUJIFILM Healthcare Americas Corporation': ['+1 800-800-4925', 'site: /contact-us/'], 'JALEX Medical': ['+1 440-541-0060', 'dir'],
  'Kapstone Medical': ['+1 704-843-7852', 'dir'], 'Medacta International': ['+41 91 696 60 60', 'site: /EN/contact-us-global'],
  'MedEnvision': ['+32 16 23 75 27', 'site'], 'Hudson Regional Health': ['+1 201-392-3100', 'dir'], 'Lincotek Medical': ['+39 0525 305808', 'site: /group/contacts/ (HQ, Italy)'],
  'Moximed, Inc.': ['+1 510-887-3300', 'site'], 'Naviswiss AG': ['+41 61 761 85 37', 'dir'], 'OrthAlign, Inc.': ['+1 949-715-2424', 'dir'],
  'Raymond Fox & Associates': ['+1 619-296-4595', 'dir'], 'Shoulder Innovations': ['+1 616-294-1026', 'site'], 'RoboMed-DDI': ['+1 949-446-6849', 'dir'],
  'Sanara MedTech Inc.': ['+1 817-529-2300', 'dir'], 'Mizuho OSI': ['+1 800-777-4674', 'dir'], 'SpiTrex Orthopedics': ['+1 717-945-7451', 'dir'],
  'Tissue Regenix Group formerly CellRight Technologies': ['+1 866-691-7251', 'site'], 'Viticus Group': ['+1 725-377-8580', 'site'],
  'Viatris': ['+1 724-514-1800', 'dir'], 'Unify Medical': ['+1 727-209-7436', 'dir'], 'Wuhu Ruijin Medical Instrument & Device Co., Ltd.': ['+86 553 267 2510', 'dir'],
  'Weatherby Healthcare': ['+1 954-343-3050', 'site'], 'Tetrous, Inc.': ['+1 331-307-7499', 'site'], 'Advita Ortho': ['+1 833-423-8482', 'site'],
  'Anika Therapeutics': ['+1 781-457-9000', 'site'], 'BioAccess': ['+1 305-614-7686', 'site'], 'Bone & Joint Journal': ['+44 20 7782 0010', 'site: /about'],
  'BONESUPPORT AB': ['+46 46 286 53 70', 'site'], 'Clarius Mobile Health': ['+1 778-800-9975', 'site'], 'Endeavor Orthopaedics': ['+1 800-405-8862', 'site'],
  'GE HealthCare': ['+1 800-437-1171', 'site'], 'Highpower Validation Testing & Lab Services': ['+1 888-722-1529', 'site'],
  'Irrimax Corporation': ['+1 770-807-8445', 'site'], 'Maxx Orthopedics': ['+1 484-342-0092', 'site'], 'MedSkin Solutions Dr. Suwelack AG': ['+49 2543 21820', 'site'],
  'OnliOrthopedics': ['+1 770-282-7327', 'site'], 'Restor3d': ['+1 984-888-0593', 'site'], 'Rose Micro Solutions': ['+1 716-608-0006', 'site: /pages/about-us'],
  'Science Care, Inc.': ['+1 800-417-3747', 'site'], 'Poly-Med': ['+1 864-328-0008', 'site'], 'Unik Orthopedics': ['+1 408-883-5842', 'site'],
  'Vericel Corporation': ['+1 800-453-6948', 'site'], 'Vertex Pharmaceuticals': ['+1 617-341-6100', 'site'],
};
const plan = {};
for (const r of inv) {
  const ph = PHONE[r.companyName];
  const site = scan[r.id]?.site ?? r.websiteUrl;
  const v = li[r.id];
  const onRecord = v?.onRecord ? v.onRecord.replace(/^http:/, 'https:').replace(/\/$/, '') : null;
  plan[r.id] = {
    exhibitorId: r.id, companyName: r.companyName, website: site ?? null,
    phone: ph?.[0] ?? null,
    phoneSource: ph ? (ph[1] === 'dir' ? `Official event exhibitor directory (${r.sourceDetailUrl ?? 'AAOS 2027 exhibitor list'})` : `Official company website ${site} (${ph[1]})`) : 'No official company number found (not in the event directory; none published on the official website)',
    companyLinkedInUrl: v?.verified ?? null,
    linkedInEvidence: v?.verified ? v.how : `Not verified (${(v?.checks ?? []).map((c) => `${c.url.replace('https://www.linkedin.com', '')}→${c.status === 200 ? c.website ?? 'no website listed' : c.status}`).join('; ') || 'no candidate page'})`,
    // The import copied the directory's URL onto our new contacts; replace it there when a different page was verified.
    replaceUnverifiedLinkedIn: v?.verified && onRecord && onRecord !== v.verified && !v.checks.some((c) => c.url === onRecord && c.final === v.verified) ? r.companyLinkedInUrl : null,
    existingCompanyLinkedInUrl: r.companyLinkedInUrl ?? null,
  };
}
const missing = Object.keys(PHONE).filter((n) => !inv.some((r) => r.companyName === n));
if (missing.length) throw new Error(`PHONE names not in inventory: ${missing}`);
fs.writeFileSync(`${dir}/completion-plan.json`, JSON.stringify(plan, null, 1));
const all = Object.values(plan);
console.log({ withPhone: all.filter((p) => p.phone).length, withLinkedIn: all.filter((p) => p.companyLinkedInUrl).length, replaceOnContacts: all.filter((p) => p.replaceUnverifiedLinkedIn).length });
