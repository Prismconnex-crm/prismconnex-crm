// Strict, automatic acceptance of people found on a company's OWN website (no guessing, no invented data).
// A person is accepted only when a person-name line sits directly next to a job-title line (or a schema.org
// Person with jobTitle) on a team/about/contact-type page of the company's own site. Emails are attached only
// when printed on that site and the local part matches the person's name; LinkedIn only when the /in/ slug
// matches the name. The company phone comes from the CRM record, else the site's own tel: link; the company
// LinkedIn page only from a link on the company's own site.
const P = String.raw`(?:van|von|de|der|den|da|di|du|dos|das|del|della|le|la|ten|ter|bin|al|el|y)`;
const TOK = String.raw`(?:\p{Lu}[\p{Ll}’'\-]+(?:-\p{Lu}[\p{Ll}’']+)?|Mc\p{Lu}\p{Ll}+|O’\p{Lu}\p{Ll}+|\p{Lu}\.)`;
const NAME_RE = new RegExp(String.raw`^(?:(?:Dr|Prof|Ing|Dipl\.-Ing|Mr|Mrs|Ms)\.?\s+)?(${TOK}(?:\s+(?:${P}\s+)*${TOK}){1,3})(?:,?\s+(?:MD|PhD|Ph\.D\.|MBA|MSc|BSc|PE|P\.Eng|CPA|Jr\.|Sr\.|II|III))*$`, 'u');
const TITLE_RE = /\b(CEO|CFO|COO|CTO|CMO|CCO|CRO|CSO|CIO|Chief\s+\w+(\s+\w+)?\s+Officer|President|Vice[- ]President|VP|SVP|EVP|Founder|Co-?Founder|Owner|Managing\s+Director|Managing\s+Partner|General\s+Manager|Director|Head\s+of|Manager|Chair(man|woman|person)|Board\s+Chair|Chair\s+of|Partner|Principal|Sales|Marketing|Business\s+Development|Account\s+(Manager|Executive)|Engineer|Consultant|Representative|Coordinator|Specialist|Officer|Geschäftsführer(in)?|Geschäftsleitung|Inhaber(in)?|Vertrieb\w*|Verkauf\w*|Leiter(in)?|Prokurist(in)?|Vorstand\w*|Gründer(in)?|Directeur|Directrice|Gérant(e)?|Président(e)?|Fondat(eur|rice)|Responsable|Commercial(e)?|Chargé(e)?\s+d|Ingénieur|Director(a)?\s+\w+|Gerente|Diretor(a)?|Presidente|Fundador(a)?|Socio|Sócio|Comercial|Ventas|Vendas|Amministratore|Direttore|Titolare|Responsabile|Eigenaar|Directeur|Bedrijfsleider|Verkoop\w*|Accountmanager|Vertegenwoordiger|Prezes|Dyrektor|Kierownik|Handlowiec|Genel\s+Müdür|Müdür|Satış|Kurucu|Yönetim)\b/iu;
const STOP = new Set(('about us our the team contact home news more read view all products product solutions service services sales support customer global group company limited ltd gmbh inc llc srl sas spa bv ag sa co kg oy ab plc corporation international industries industrial systems technology technologies engineering manufacturing equipment machinery water energy solar power group holding holdings privacy policy terms cookie cookies settings accept reject menu search login sign register cart shop store download downloads brochure catalog catalogue careers career jobs job vacancies apply learn discover explore find get started request quote demo free trial new latest upcoming events event exhibition show booth stand hall visit welcome hello thank thanks follow subscribe newsletter email phone call fax address office offices headquarters location locations map directions opening hours monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december north south east west central europe asia america africa united states kingdom middle european american british german french spanish italian dutch canadian australian quality safety health environment management board directors executive leadership meet people staff members member department division region regional area country world worldwide national local general technical commercial financial operations human resources marketing business development account key project projects production purchasing logistics engineering research development innovation digital data cloud software hardware network security media press release releases blog article articles story stories case study studies whitepaper webinar video videos gallery photo photos image images certificate certificates certification award awards partner partners distributor distributors dealer dealers client clients customers testimonials faq help legal imprint impressum datenschutz kontakt startseite unternehmen über uns produkte leistungen accueil société nos notre contactez mentions légales chi siamo contatti prodotti quienes somos contacto productos inicio sobre nós produtos início over ons producten diensten hakkımızda iletişim ürünler anasayfa sales manager director officer head chief vice president founder owner partner engineer specialist coordinator assistant consultant representative agent customer care service center centre desk team lead leader senior junior associate intern trainee unit units option options page select overview übersicht zur encryption tunnel sale after pre brand premium manufacturer trusted oem exchanger plate coil fan air side rental wind disk doe lorem ipsum test testing system solution analysis analytics platform machine machines pump pumps valve valves tool tools material materials cable cables sensor sensors control controls my account cart checkout english deutsch français español italiano privacy cookie powered by copyright rights reserved mitglied unser unsere unsere engagement abverkauf mietmaschinen hochdruck servicestellen geschäftsleitung verwaltungsrat ansprechpartner standort standorte filiale niederlassung kundendienst notre nos votre équipe direction membre del della nuestro nuestra nosso nossa ons onze some cool facts fact linked in painting works message quote testimonial review assurance qualité qualite assistance administration comptabilité accueil secrétariat service client support technique achats logistique vente ventes direction générale relations presse ressources humaines recrutement').split(' '));
const GEO = /^(north|south|east|west|central|emea|apac|dach|latam|americas?|europe|asia|africa|middle east|nordics?|benelux|iberia|uk|usa?|us|canada|mexico|brazil|china|india|japan|germany|france|italy|spain|uae|gcc|mena|global|international|worldwide|[A-Z]{2})\b/i;
export function foreignOrgTail(jobTitle, companyName, host) {
  const m = jobTitle.match(/(,|\bat\b)\s*([^,–—]+)$/); if (!m) return false;
  const sep = m[1]; m[1] = m[2];
  const tail = m[1].trim(); if (TITLE_RE.test(tail) || ROLE.test(tail) || GEO.test(tail)) return false;
  if (!/^\p{Lu}/u.test(tail) || tail.split(/\s+/).length > 4) return false;
  if (/\b(the|board|directors?|sales|marketing|operations|engineering|finance|financial|technology|products?|business|company|group|supervisory|management|research|development|strategy|human|customer|corporate|investor|r&d|applications?|licensing|automotive|project|projects|talent|governance|workforce|data|risk|legal|compliance|it|digital|service|services|support|quality|hr|people|culture|communications?|media|brand|growth|innovation|partnerships?|channel|accounts?|procurement|purchasing|logistics|supply|manufacturing|production|plant|factory|retail|commercial|export|exports|import|technical|training|education|academy|programs?|programmes?|infrastructure|asset|property|licensing|registration|solutions|division|unit|region|regional|national|team|office|branch|hydrogen|mobility|energy|software|hardware|cloud|security|aerospace|marine|rail|construction|design|architecture|interiors?|planning|estimation|safety|environment|sustainability|esg|treasury|tax|audit|controlling)\b/i.test(tail)) return false;
  if (sep === ',' && tail.split(/\s+/).length === 1 && tail.length <= 3) return false;
  if (sep === ',' && (/\b(und|and|et|de|del|der|für|for|&)\b|\//i.test(tail) || /\b(Mitte|Nord|Süd|Ost|West|Sud|America|Luxembourg|Belgium|France|Fran|Broadcast|Trustee|Systems|Inc|Technik|electronics|Edmonton|Crissier|Llantrisant|Softwaresupport|Gebiets\w*|\w*leiter)\b/i.test(tail) || /(ung|ik|tion|ment|support|systems)$/i.test(tail))) return false;
  const own = new Set([...fold(companyName || '').split(/[^a-z0-9]+/), ...(host || '').split(/[^a-z0-9]+/)].filter((w) => w.length > 2));
  return !fold(tail).split(/[^a-z0-9]+/).some((w) => w.length > 2 && own.has(w));
}
const FAKE = /^(john doe|jane doe|isaac newton|albert einstein|lorem ipsum|max mustermann|erika mustermann|jean dupont|mario rossi)$/i;
const PART = new Set(['van','von','de','der','den','da','di','du','dos','das','del','della','le','la','ten','ter','bin','al','el','y']);
const ORG = /\b(Group|Enterprises?|Ltd|Limited|Inc|LLC|GmbH|AG|S\.?A\.?|S\.?p\.?A|Ports?|Holdings?|Corporation|Corp|PLC|Company|Bau|Partners|Consultancy|Associates)\b/;
const NOUNY = /(ung|keit|heit|schaft|stellen|maschinen|tion|ment|ismus|ität|ship|ness|ware|ly|ed)$/;
const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/\u00ad/g, '');
const ROLE = /\b(CEO|CFO|COO|CTO|CMO|CCO|CRO|CSO|CIO|Chief|President|Vice|VP|SVP|EVP|Founder|Co-?Founder|Owner|Director|Head|Manager|Chair(man|woman|person)|Board\s+Chair|Chair\s+of|Partner|Principal|Engineer|Consultant|Representative|Coordinator|Specialist|Officer|Executive|Geschäftsführer(in)?|Geschäftsleitung|Inhaber(in)?|Leiter(in)?|Leitung|Prokurist(in)?|Vorstand|Gründer(in)?|Berater(in)?|Directeur|Directrice|Gérant(e)?|Président(e)?|Fondat(eur|rice)|Responsable|Chargé(e)?|Ingénieur|Director(a)?|Gerente|Diretor(a)?|Presidente|Fundador(a)?|Socio|Sócio|Amministratore|Direttore|Titolare|Responsabile|Commerciale|Eigenaar|Bedrijfsleider|Accountmanager|Vertegenwoordiger|Prezes|Dyrektor|Kierownik|Handlowiec|Müdür|Müdürü|Kurucu)\b/iu;
const STAFFPAGE = /(leader|team|management|executive|about|who-we-are|our-people|people|board|founder|contact|staff|directors|meet|impressum|imprint|kontakt|ueber-uns|uber-uns|unternehmen|ansprechpartner|anprechpartner|equipe|qui-sommes|a-propos|chi-siamo|contatti|quienes-somos|nosotros|equipo|contacto|over-ons|ons-team|medewerkers|contato|sobre|equipa|o-nas|kontakty|zespol|hakkimizda|iletisim|ekibimiz)/i;
const BADPAGE = /(blog|news|press|testimonial|case-?stud|event|webinar|podcast|stories|story|article|award|customer|client|reference|speaker|product|shop|store|catalog|career|job|vacanc|recruit|portfolio|project|gallery)/i;
const fold = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const nameKey = (n) => { const t = fold(n).replace(/^(dr|prof|mr|mrs|ms|ing)\.?\s+/, '').replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean); return t.length ? `${t[0]} ${t[t.length - 1]}` : ''; };
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s\-’'])\p{Ll}/gu, (m) => m.toUpperCase());

export function cleanName(raw, companyName) {
  let s = decode(raw).replace(/\s+/g, ' ').trim().replace(/^Professor\s+/i, 'Prof. ').replace(/^(Herr|Frau|Mr\.?|Mrs\.?|Ms\.?|M\.|Mme\.?|Sig\.(ra)?|Sr\.|Sra\.)\s+/i, '');
  if (s.length < 5 || s.length > 40) return null;
  if (/^[\p{Lu}\s.\-’']+$/u.test(s) && /\p{Lu}{3,}/u.test(s)) s = titleCase(s); // "JOHN SMITH" → "John Smith"
  const m = s.match(NAME_RE); if (!m) return null;
  const name = m[1];
  if (ROLE.test(name) || TITLE_RE.test(name) || FAKE.test(name) || /['’]s Bio$/i.test(s)) return null;
  if (PART.has(fold(name.split(/\s+/).pop()))) return null;
  const toks = name.split(/\s+/);
  const words = toks.filter((t) => !/^\p{Lu}\.$/u.test(t));
  if (words.length < 2) return null;
  if (words.some((t) => STOP.has(fold(t)))) return null;
  if (words.some((t) => t.length > 18 || (t.length > 7 && NOUNY.test(fold(t))))) return null;
  const co = new Set(fold(companyName || '').split(/[^a-z]+/).filter((w) => w.length > 2));
  if (words.filter((t) => co.has(fold(t))).length >= 1 && words.length <= 2) return null; // company words, not a person
  return name;
}
export function cleanTitle(t) {
  const s = decode(t).replace(/\s+/g, ' ').trim().replace(/^[\-–|,:•·]\s*/, '').replace(/[:,;]$/, '');
  if (s.length < 2 || s.length > 70 || s.split(' ').length > 9) return null;
  if (/@|https?:|www\.|\d{3}/.test(s) || /[.!?]$/.test(s) && s.split(' ').length > 5) return null;
  if (!TITLE_RE.test(s) || !ROLE.test(s)) return null;
  return s;
}
const SENIOR = [/\b(CEO|Chief Executive|Founder|Owner|Inhaber|Geschäftsführer|Président|President|Managing Director|Gérant|Prezes|Genel Müdür|Presidente|Fundador|Titolare|Eigenaar|Amministratore)/i, /\b(Chief|CFO|COO|CTO|CMO|CCO|Vice|VP|Director|Directeur|Diretor|Direttore|Dyrektor|Head of|Leiter|Vorstand)/i, /\b(Sales|Business Development|Marketing|Commercial|Vertrieb|Verkauf|Partnership|Country|Regional|Account|Ventas|Vendas|Satış)/i, /\b(Manager|Product)/i];
const rank = (t) => { const i = SENIOR.findIndex((r) => r.test(t)); return i < 0 ? 9 : i; };

export const normPhone = (raw) => {
  if (!raw) return null;
  let s = String(raw).replace(/^tel:/i, '').replace(/[^\d+()\-\s./]/g, '').replace(/[./]/g, ' ').replace(/\s+/g, ' ').trim();
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  if (/^0+$/.test(digits) || /(\d)\1{6,}/.test(digits)) return null;
  return s;
};
export const liCompanyNorm = (u) => { const m = u.match(/linkedin\.com\/(company|showcase)\/([\w%.\-]+)/i); if (!m) return null; let slug = m[2]; try { slug = decodeURIComponent(slug); } catch {} slug = slug.replace(/[/.]+$/, ''); if (!slug || /^(linkedin|share|sharearticle)$/i.test(slug)) return null; return `https://www.linkedin.com/${m[1].toLowerCase()}/${encodeURIComponent(slug).replace(/%2D/gi, '-')}`; };
export const liPersonKey = (u) => { const m = u?.match(/linkedin\.com\/in\/([^/?#]+)/i); if (!m) return null; let s = m[1]; try { s = decodeURIComponent(s); } catch {} return s.toLowerCase().replace(/\/+$/, ''); };
const slugMatches = (url, name) => { const slug = fold(liPersonKey(url) || '').replace(/[^a-z]/g, ''); const p = fold(name).split(/\s+/).map((x) => x.replace(/[^a-z]/g, '')).filter((x) => x.length > 1); return p.length >= 2 && slug.includes(p[0]) && slug.includes(p[p.length - 1]); };
const emailMatches = (email, name) => {
  const local = fold(email.split('@')[0]).replace(/[^a-z.]/g, ''); const p = fold(name).split(/\s+/).map((x) => x.replace(/[^a-z]/g, '')).filter((x) => x.length > 1);
  if (p.length < 2) return false; const f = p[0], l = p[p.length - 1];
  return [`${f}.${l}`, `${f}${l}`, `${f[0]}${l}`, `${f[0]}.${l}`, `${f}`, `${l}.${f}`, `${f}_${l}`].includes(local) && (local !== f || f.length > 3);
};
const SHARED = /^(info|sales|office|contact|kontakt|hello|mail|admin|support|service|marketing|team|enquiries|inquiries|export|vertrieb|verkauf|post|bureau|commercial|vendas|ventas|ufficio|order|orders|accounts|hr|jobs|careers|press|media|webmaster|noreply|no-reply|reception|general|help)$/;

/** -> { people:[{fullName,jobTitle,email,personLinkedInUrl,sourceUrl}], companyPhone:{value,source}, companyLinkedIn:{value,source} } */
export function evaluate(scan, exhibitor) {
  const out = { people: [], companyPhone: null, companyLinkedIn: null };
  const host = (scan.finalHost || '').toLowerCase();
  const root = host.split('.').slice(-2).join('.');
  const ownEmail = (e) => { const d = e.split('@')[1] || ''; return d === host || d.endsWith('.' + root) || d === root; };
  const found = new Map();
  const pending = [];
  const add = (name, title, url) => pending.push({ fullName: name, jobTitle: title, email: null, personLinkedInUrl: null, sourceUrl: url });
  for (const b of scan.blocks || []) {
    if (BADPAGE.test(new URL(b.url).pathname)) continue;
    const L = b.lines; let pairs = 0;
    for (let i = 0; i < L.length && pairs < 40; i++) {
      const name = cleanName(L[i], exhibitor.companyName); if (!name) continue;
      for (const j of [i + 1, i - 1]) {
        const t = L[j] && cleanTitle(L[j]);
        if (t && !cleanName(L[j], exhibitor.companyName)) { add(name, t, b.url); pairs++; break; }
      }
      // "Name, Title" / "Name – Title" on one line
    }
    for (const l of L) {
      const m = l.match(/^(.{5,40}?)\s*[,–—|]\s*(.{3,70})$/u);
      if (m) { const n = cleanName(m[1], exhibitor.companyName), t = cleanTitle(m[2]); if (n && t) add(n, t, b.url); }
    }
  }
  for (const p of scan.jsonld || []) {
    const n = typeof p.name === 'string' && cleanName(p.name, exhibitor.companyName); const t = typeof p.jobTitle === 'string' && cleanTitle(p.jobTitle);
    if (n && t && !BADPAGE.test(new URL(p.url).pathname)) add(n, t, p.url);
  }
  // Gate per page: a staff-type page, or a page with 3+ name/title pairs, or a person confirmed by own-domain email / LinkedIn slug.
  const perPage = new Map(); for (const p of pending) perPage.set(p.sourceUrl, (perPage.get(p.sourceUrl) ?? 0) + 1);
  const emails0 = (scan.emails || []).filter((e) => /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(e) && ownEmail(e));
  for (const p of pending) {
    const k = nameKey(p.fullName); if (!k || found.has(k)) continue;
    if (/^(john|jane) doe$/i.test(p.fullName)) continue;
    const path = new URL(p.sourceUrl).pathname;
    const tail = p.jobTitle.match(/(?:,|\bat\b|\s[–—-]\s|\bof\b)\s*(.+)$/);
    if (tail && ORG.test(tail[1])) { const own = new Set([...fold(exhibitor.companyName || '').split(/[^a-z0-9]+/), ...host.split(/[^a-z0-9]+/)].filter((w) => w.length > 2)); if (!fold(tail[1]).split(/[^a-z0-9]+/).some((w) => w.length > 2 && own.has(w))) continue; }
    if (foreignOrgTail(p.jobTitle, exhibitor.companyName, host)) continue;
    const isHome = /^\/?([a-z]{2}(-[a-z]{2})?\/?)?(index\.\w+)?$/i.test(path);
    const confirmed = emails0.some((e) => emailMatches(e, p.fullName)) || (scan.liPeople || []).some((x) => slugMatches(x.u, p.fullName));
    if (confirmed || (!isHome && (STAFFPAGE.test(path) || perPage.get(p.sourceUrl) >= 3))) found.set(k, p);
  }
  // A page that yields a huge list is a directory/customer list, not the company's staff: drop it.
  if (found.size > 60) found.clear();
  const emails = (scan.emails || []).filter((e) => /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(e) && ownEmail(e) && !SHARED.test(e.split('@')[0]));
  for (const p of found.values()) {
    const e = emails.find((x) => emailMatches(x, p.fullName)); if (e) p.email = e;
    const li = (scan.liPeople || []).find((x) => slugMatches(x.u, p.fullName)); if (li) p.personLinkedInUrl = `https://www.linkedin.com/in/${encodeURIComponent(liPersonKey(li.u)).replace(/%2D/gi, '-')}`;
  }
  out.people = [...found.values()].sort((a, b) => rank(a.jobTitle) - rank(b.jobTitle)).slice(0, 10);
  // Company phone: CRM record first, else the site's own tel: link (home page first, most frequent).
  const crm = normPhone(exhibitor.phone);
  if (crm) out.companyPhone = { value: crm, source: 'CRM company record' };
  else {
    const counts = new Map();
    for (const t of scan.phones || []) { const n = normPhone(t.n); if (n) counts.set(n, (counts.get(n) ?? 0) + (t.home ? 3 : 1)); }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) out.companyPhone = { value: best[0], source: `tel: link on ${host}` };
  }
  // Company LinkedIn: CRM record first, else a /company/ link on the company's own site (one dominant page).
  if (exhibitor.companyLinkedInUrl) out.companyLinkedIn = { value: exhibitor.companyLinkedInUrl, source: 'CRM company record' };
  else {
    const counts = new Map();
    for (const l of scan.liCompany || []) { const n = liCompanyNorm(l.u); if (n) counts.set(n.toLowerCase(), { u: n, c: (counts.get(n.toLowerCase())?.c ?? 0) + 1 }); }
    const list = [...counts.values()].sort((a, b) => b.c - a.c);
    if (list.length && (list.length === 1 || list[0].c > list[1].c) && list.length <= 3) out.companyLinkedIn = { value: list[0].u, source: `linked from ${host}` };
  }
  return out;
}
