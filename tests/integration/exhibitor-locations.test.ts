import { describe, expect, it } from "vitest";
import {
  decodeHtml,
  isThirdPartyAddress,
  dedupeLocations,
  extractJsonLdLocations,
  extractTextLocations,
  findCandidatePages,
  fullAddress,
  googleMapsUrl,
  isLocationEnrichmentEvent,
  jobStatusFor,
  locationDedupeKey,
  locationFromRegisterAddress,
  officeTypeFromLabel,
  pagesFromSitemap,
  parseAddressBlock,
  parseRobots,
  robotsAllows,
  scoreLocation,
  sitemapsFromRobots,
  summarizeLocations,
} from "@/lib/exhibitors/locations";
import { parseRegisteredOffice } from "@/lib/exhibitors/companies-house";

describe("event scope", () => {
  it("only BETT is eligible for location fetching", () => {
    expect(isLocationEnrichmentEvent("bett-show-london-2027-01-20")).toBe(true);
    expect(isLocationEnrichmentEvent("medica-dusseldorf-2026-11-16")).toBe(false);
    expect(isLocationEnrichmentEvent(null)).toBe(false);
  });
});

describe("officeTypeFromLabel", () => {
  it("classifies only from explicit wording", () => {
    expect(officeTypeFromLabel("US Headquarters")).toBe("HEADQUARTERS");
    expect(officeTypeFromLabel("Denmark (Head Office)")).toBe("HEADQUARTERS");
    expect(officeTypeFromLabel("Scottish Regional Office")).toBe("REGIONAL_OFFICE");
    expect(officeTypeFromLabel("Registered Office")).toBe("OTHER");
    expect(officeTypeFromLabel("UK Office")).toBe("UNCLASSIFIED");
    expect(officeTypeFromLabel(null)).toBe("UNCLASSIFIED");
  });
});

describe("parseAddressBlock", () => {
  it("reads a UK address with county and postcode", () => {
    const parsed = parseAddressBlock(["Unit 5, Park Road", "Chelmsford", "Essex", "CM1 1AA", "United Kingdom"]);
    expect(parsed).toMatchObject({
      streetAddress: "Unit 5, Park Road",
      city: "Chelmsford",
      state: "Essex",
      postalCode: "CM1 1AA",
      country: "United Kingdom",
      countryFromPostcode: false,
    });
  });

  it("reads a US 'City, ST 12345' line", () => {
    const parsed = parseAddressBlock(["1200 Main Street, Suite 400", "Austin, TX 78701"]);
    expect(parsed).toMatchObject({ city: "Austin", state: "TX", postalCode: "78701", country: "United States", countryFromPostcode: true });
  });

  it("reads a European postcode only when the country is printed", () => {
    expect(parseAddressBlock(["Vesterbrogade 10", "1620 København", "Denmark"])).toMatchObject({
      city: "København",
      postalCode: "1620",
      country: "Denmark",
    });
    expect(parseAddressBlock(["Vesterbrogade 10", "1620 København"])).toBeNull();
  });

  it("rejects product sizes that look like postcodes (inward code never uses M)", () => {
    expect(parseAddressBlock(["Chair weighs just 3.4kg", "Fold flat frame ensures compact stacking", "W40 0MM"])).toBeNull();
  });

  it("rejects marketing copy and certificates as streets", () => {
    expect(parseAddressBlock(["entertainment and business brilliance.", "Featured Products", "PA50 3HD"])).toBeNull();
    expect(
      parseAddressBlock(["ISO 9001 – Quality Management", "Bristol & Bath Science Park", "Bristol", "BS16 7FR"])
    ).toMatchObject({ streetAddress: "Bristol & Bath Science Park", city: "Bristol" });
  });

  it("does not read the Dutch postcode letters as a city", () => {
    const parsed = parseAddressBlock(["8th Floor, Wilhelmina van Pruisenweg 104", "2595 AN Den Haag", "Netherlands"]);
    expect(parsed).toMatchObject({ postalCode: "2595 AN", city: "Den Haag", country: "Netherlands" });
  });

  it("moves a country printed before the postcode out of the city", () => {
    const parsed = parseAddressBlock(["Glenside Business Park, Glenside", "United Kingdom PE11 3SA"]);
    expect(parsed?.city).toBe("Glenside");
    expect(parsed?.country).toBe("United Kingdom");
  });

  it("treats a US state name as the state, not the city", () => {
    const parsed = parseAddressBlock(["880 Technology Drive", "Ann Arbor", "Michigan", "MI 48108"]);
    expect(parsed).toMatchObject({ city: "Ann Arbor", state: "MI", postalCode: "48108" });
  });

  it("handles a country printed between the city and the postcode", () => {
    expect(
      parseAddressBlock(["Adress: Office 224a North London Business Park, Building 3, Oakleigh Road South, New Southgate, London, United Kingdom, N11 1GN"])
    ).toMatchObject({ streetAddress: "Office 224a North London Business Park, Building 3", city: "London", country: "United Kingdom", countryFromPostcode: false });
  });

  it("strips an address label and reads a postcode printed before the city", () => {
    expect(parseAddressBlock(["Registered Address:  4 Riversdale Crescent", "EH12 5QT Edinburgh", "United Kingdom"])).toMatchObject({
      streetAddress: "4 Riversdale Crescent",
      city: "Edinburgh",
      postalCode: "EH12 5QT",
    });
  });

  it("strips longer address labels and punctuation-only fragments", () => {
    expect(parseAddressBlock(["Registered office address:167-169, Great Portland Street", ".", "London W1W 5PF"])).toMatchObject({
      streetAddress: "167-169, Great Portland Street",
      city: "London",
    });
    expect(parseAddressBlock(["Mailing address: 4000 Pimlico Dr, Suite 114-119", "Pleasanton, CA 94588"])).toMatchObject({
      streetAddress: "4000 Pimlico Dr, Suite 114-119",
      city: "Pleasanton",
    });
  });

  it("drops a registration-number line", () => {
    expect(
      parseAddressBlock(["Chamber of Commerce - nr: 64879348", "BalanceBox America", "145 Bluffs Court", "Canton, GA 30114", "USA"])
    ).toMatchObject({ streetAddress: "145 Bluffs Court", city: "Canton", state: "GA" });
  });

  it("rejects prices and postcode areas that do not exist", () => {
    expect(parseAddressBlock(["&pound; 4.15, Buy Now", "Aurora", "AX58 2BL"])).toBeNull();
    expect(parseAddressBlock(["12 Fake Street", "Nowhere", "QQ1 1AA"])).toBeNull();
  });

  it("does not take 'St' (Saint) as a street", () => {
    expect(parseAddressBlock(["St Petersburg, Florida", "St. Petersburg, FL 33701"])).toBeNull();
  });

  it("rejects a block with no street line", () => {
    expect(parseAddressBlock(["London", "EC1A 1BB"])).toBeNull();
  });

  it("drops menu items above the street", () => {
    const parsed = parseAddressBlock(["Home", "About", "10 Downing Street", "London", "SW1A 2AA"]);
    expect(parsed?.streetAddress).toBe("10 Downing Street");
    expect(parsed?.city).toBe("London");
  });
});

describe("extractTextLocations", () => {
  it("captures every labelled office in a footer, not just the first", () => {
    const html = `
      <footer>
        <h4>US Headquarters</h4><p>500 Market Street<br>San Francisco, CA 94105</p>
        <h4>Denmark (Head Office)</h4><p>Vesterbrogade 10<br>1620 Copenhagen<br>Denmark</p>
        <h4>Scottish Regional Office</h4><p>12 George Street<br>Edinburgh<br>EH2 2PF</p>
        <p>Tel: +44 131 000 0000 · info@example.com</p>
      </footer>`;
    const found = dedupeLocations(extractTextLocations(html));
    expect(found).toHaveLength(3);
    const byName = Object.fromEntries(found.map((row) => [row.officeName, row]));
    expect(byName["US Headquarters"]).toMatchObject({ officeType: "HEADQUARTERS", city: "San Francisco", state: "CA", country: "United States" });
    expect(byName["Denmark (Head Office)"]).toMatchObject({ officeType: "HEADQUARTERS", city: "Copenhagen", country: "Denmark" });
    expect(byName["Scottish Regional Office"]).toMatchObject({ officeType: "REGIONAL_OFFICE", city: "Edinburgh", postalCode: "EH2 2PF" });
  });

  it("ignores phone numbers and copyright lines", () => {
    const html = `<p>Call 0800 123 4567</p><p>© 2024 Acme Ltd. Registered in England 01234567</p>`;
    expect(extractTextLocations(html)).toEqual([]);
  });

  it("keeps a switchboard number out of the street", () => {
    const html = `<p>Switchboard: 020 7212 9090</p><p>Albion West</p><p>5 Commercial Street</p><p>Hereford</p><p>HR1 2AJ</p>`;
    const [row] = extractTextLocations(html);
    expect(row.streetAddress).toBe("5 Commercial Street");
    expect(row.city).toBe("Hereford");
  });

  it("does not merge two offices printed one after another", () => {
    const html = `<p>2801 Centerville Rd</p><p>Wilmington, DE 19808</p><p>Calle de Alcalá 21</p><p>28014 Madrid</p><p>Spain</p>`;
    const rows = dedupeLocations(extractTextLocations(html));
    const madrid = rows.find((row) => row.city === "Madrid");
    expect(madrid?.streetAddress).toBe("Calle de Alcalá 21");
    expect(rows.find((row) => row.city === "Wilmington")?.streetAddress).toBe("2801 Centerville Rd");
  });

  it("drops phone numbers and encoded e-mails from a block", () => {
    const html = `<p>(+1) 469.531.4152, emV1c2FiaGlzaGVrLm1hdGh1ckB6ZXVz</p><p>Level 5A, Maple House, 149 Tottenham Ct Rd</p><p>London W1T 7NF</p>`;
    const [row] = extractTextLocations(html);
    expect(row.streetAddress).toBe("Level 5A, Maple House");
    expect(row.city).toBe("London");
  });

  it("reads <address> elements", () => {
    const html = `<address>Head Office<br>4 Station Road<br>Colchester<br>CO1 1AA</address>`;
    const [row] = extractTextLocations(html);
    expect(row).toMatchObject({ method: "address-tag", officeName: "Head Office", officeType: "HEADQUARTERS", city: "Colchester" });
  });
});

describe("extractJsonLdLocations", () => {
  it("reads PostalAddress fields and published coordinates", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@type": "LocalBusiness",
      name: "Acme Leeds Office",
      geo: { latitude: 53.8, longitude: -1.55 },
      address: { "@type": "PostalAddress", streetAddress: "1 Wellington Place", addressLocality: "Leeds", postalCode: "LS1 4AP", addressCountry: "GB" },
    })}</script>`;
    const [row] = extractJsonLdLocations(html);
    expect(row).toMatchObject({ city: "Leeds", postalCode: "LS1 4AP", country: "United Kingdom", latitude: 53.8, longitude: -1.55, method: "jsonld" });
  });

  it("skips event venues, which are not company offices", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@type": "Event",
      name: "Annual conference",
      location: { "@type": "Place", name: "The Venetian", address: { "@type": "PostalAddress", streetAddress: "3355 S Las Vegas Blvd", addressLocality: "Las Vegas", addressRegion: "Nevada", postalCode: "89109", addressCountry: "US" } },
    })}</script>`;
    expect(extractJsonLdLocations(html)).toEqual([]);
  });

  it("cleans stuffed locality and country fields", () => {
    const html = `<script type="application/ld+json">{"@type":"Organization","address":{"@type":"PostalAddress","streetAddress":"Level 5A, Maple House, 149 Tottenham Ct Rd","addressLocality":"London, United Kingdom, W1T 7NF","postalCode":"W1T 7NF","addressCountry":"London, UK"}}</script>`;
    expect(extractJsonLdLocations(html)[0]).toMatchObject({ city: "London", country: "United Kingdom" });
    const egypt = `<script type="application/ld+json">{"@type":"Organization","address":{"@type":"PostalAddress","streetAddress":"Building 25, Street 10","addressLocality":"Cairo","addressCountry":"EG"}}</script>`;
    expect(extractJsonLdLocations(egypt)[0].country).toBe("Egypt");
  });

  it("never invents coordinates", () => {
    const html = `<script type="application/ld+json">{"@type":"Organization","address":{"@type":"PostalAddress","streetAddress":"1 High St","addressLocality":"Derby","postalCode":"DE1 1AA"}}</script>`;
    expect(extractJsonLdLocations(html)[0]).toMatchObject({ latitude: null, longitude: null });
  });
});

describe("dedupe and scoring", () => {
  it("merges the same office found twice, keeping the label", () => {
    const base = { region: null, latitude: null, longitude: null, addressLine2: null, countryFromPostcode: false, rawText: "" };
    const merged = dedupeLocations([
      { ...base, officeName: null, officeType: "UNCLASSIFIED", streetAddress: "4 Station Road", city: "Colchester", state: null, postalCode: "CO1 1AA", country: "United Kingdom", method: "text" },
      { ...base, officeName: "Head Office", officeType: "HEADQUARTERS", streetAddress: "4 Station Road", city: "Colchester", state: null, postalCode: "CO1 1AA", country: "United Kingdom", method: "address-tag" },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].officeName).toBe("Head Office");
    expect(locationDedupeKey(merged[0])).toBe("p:co11aa|s:4stationroad");
  });

  it("scores with named factors and never reaches 100", () => {
    const [row] = extractJsonLdLocations(
      `<script type="application/ld+json">{"@type":"Place","name":"HQ","address":{"@type":"PostalAddress","streetAddress":"1 High St","addressLocality":"Derby","addressRegion":"Derbyshire","postalCode":"DE1 1AA","addressCountry":"United Kingdom"}}</script>`
    );
    const scored = scoreLocation(row, "contact");
    expect(scored.score).toBeLessThanOrEqual(95);
    expect(scored.status).toBe("VERIFIED");
    expect(scored.factors.join(" ")).toMatch(/contact page/);
  });

  it("rolls exhibitor status up from its locations", () => {
    expect(jobStatusFor([])).toBe("NOT_FOUND");
    expect(jobStatusFor(["NEEDS_REVIEW", "VERIFIED"])).toBe("VERIFIED");
    expect(jobStatusFor(["NEEDS_REVIEW"])).toBe("NEEDS_REVIEW");
  });
});

describe("page discovery and robots", () => {
  it("ranks contact links first and stays on the official site", () => {
    const html = `<a href="/about-us">About</a><a href="https://other.com/contact">x</a><a href="/support">Contact us</a><a href="/our-offices">Offices</a>`;
    expect(findCandidatePages(html, "https://www.acme.com/")).toEqual([
      "https://www.acme.com/support",
      "https://www.acme.com/our-offices",
      "https://www.acme.com/about-us",
    ]);
  });

  it("honours Disallow for every crawler", () => {
    const rules = parseRobots("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nDisallow: /*.pdf$");
    expect(robotsAllows(rules, "/contact")).toBe(true);
    expect(robotsAllows(rules, "/private/x")).toBe(false);
    expect(robotsAllows(rules, "/a.pdf")).toBe(false);
  });
});

describe("display helpers", () => {
  it("builds the copy line and maps link from printed fields only", () => {
    const row = { streetAddress: "4 Station Road", city: "Colchester", postalCode: "CO1 1AA", country: "United Kingdom" };
    expect(fullAddress(row)).toBe("4 Station Road, Colchester, CO1 1AA, United Kingdom");
    expect(googleMapsUrl(row)).toBe(
      "https://www.google.com/maps/search/?api=1&query=4%20Station%20Road%2C%20Colchester%2C%20CO1%201AA%2C%20United%20Kingdom"
    );
    expect(googleMapsUrl({})).toBeNull();
  });

  it("summarises from the records", () => {
    const summary = summarizeLocations([
      { country: "United States", officeType: "HEADQUARTERS", fetchedAt: "2026-12-14T10:00:00Z" },
      { country: "United Kingdom", officeType: "REGIONAL_OFFICE", fetchedAt: "2026-12-14T11:00:00Z" },
      { country: "United Kingdom", officeType: "UNCLASSIFIED", fetchedAt: "2026-12-13T11:00:00Z" },
    ]);
    expect(summary).toEqual({ total: 3, countries: 2, headquarters: 1, regional: 1, lastUpdated: "2026-12-14T11:00:00.000Z" });
  });
});


describe("deep pass helpers", () => {
  it("reads the registered office line from a Companies House profile", () => {
    const html = `<dt>Registered office address</dt><dd><span class="text data" id="roa-address">
        Unit 28, 46 The Calls, Leeds, England, LS2 7EY
      </span></dd>`;
    const line = parseRegisteredOffice(html);
    expect(line).toBe("Unit 28, 46 The Calls, Leeds, England, LS2 7EY");
    const location = locationFromRegisterAddress(line!);
    expect(location).toMatchObject({
      officeName: "Registered office",
      officeType: "OTHER",
      streetAddress: "Unit 28, 46 The Calls",
      city: "Leeds",
      postalCode: "LS2 7EY",
      country: "United Kingdom",
      method: "registry",
    });
    expect(scoreLocation(location!, "other").status).toBe("VERIFIED");
    expect(parseRegisteredOffice("<p>nothing</p>")).toBeNull();
  });

  it("finds contact and legal pages in a sitemap, same site only", () => {
    const xml = `<urlset><url><loc>https://acme.com/blog/post-1</loc></url><url><loc>https://acme.com/impressum</loc></url>
      <url><loc>https://acme.com/contact-us</loc></url><url><loc>https://other.com/contact</loc></url><url><loc>https://acme.com/privacy-policy</loc></url></urlset>`;
    expect(pagesFromSitemap(xml, "https://www.acme.com/")).toEqual([
      "https://acme.com/contact-us",
      "https://acme.com/impressum",
      "https://acme.com/privacy-policy",
    ]);
    expect(sitemapsFromRobots("User-agent: *\nSitemap: https://acme.com/sitemap_index.xml")).toEqual(["https://acme.com/sitemap_index.xml"]);
  });

  it("follows imprint and privacy links from the homepage", () => {
    const html = `<a href="/impressum">Impressum</a><a href="/privacy">Privacy policy</a><a href="/blog">Blog</a>`;
    expect(findCandidatePages(html, "https://acme.de/")).toEqual(["https://acme.de/impressum", "https://acme.de/privacy"]);
  });
});

describe("rules v5 — legal-page addresses", () => {
  it("drops a regulator's address printed in a privacy notice", () => {
    const html = `<p>You can complain to the Information Commissioner's Office</p><p>Wycliffe House, Water Lane</p><p>Wilmslow SK9 5AF</p>`;
    const found = extractTextLocations(html);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((loc) => isThirdPartyAddress(loc, "Magic School Inc", "www.magicschool.ai"))).toBe(true);
  });

  it("drops a named organisation that is not the exhibitor, keeps the exhibitor's own", () => {
    const html = `<p>Oxford University Press (registered office: Great Clarendon Street, Oxford OX2 6DP)</p><p>AQA Education (registered office: Devas Street, Manchester M15 6EX)</p>`;
    const found = extractTextLocations(html);
    const kept = found.filter((loc) => !isThirdPartyAddress(loc, "AQA", "www.aqa.org.uk"));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ streetAddress: "Devas Street", city: "Manchester", postalCode: "M15 6EX" });
    const epa = extractTextLocations(`<p>Construction EPA (registered office: Preston New Road, Samlesbury, Lancashire, PR5 0UP)</p>`);
    expect(epa.every((loc) => isThirdPartyAddress(loc, "AQA", "www.aqa.org.uk"))).toBe(true);
    const rep = extractTextLocations(`<p>AGORA GLOBAL PARTNERS LLP at 128, City Road, London EC1V 2NX</p>`);
    expect(rep.every((loc) => isThirdPartyAddress(loc, "Kami", "www.kamiapp.com"))).toBe(true);
  });

  it("never takes a company number, a sentence, a postcode-town or a bare suite as the street", () => {
    expect(parseAddressBlock(["05445654, Anton House, Chantry Street, Andover SP10 1DE"])?.streetAddress).toBe("Anton House, Chantry Street");
    expect(parseAddressBlock(["2. Who is responsible for your data: SPARKLI AG, Churerstrasse 158, 8808 Pfäffikon, Switzerland"])?.streetAddress).toBe("Churerstrasse 158");
    expect(parseAddressBlock(["69960 Mannheim, Richmodstraße 6, 50667 Köln, Germany"])?.streetAddress).toBe("Richmodstraße 6");
    expect(parseAddressBlock(["Suite 900, Raleigh, NC 27601"])).toBeNull();
  });

  it("decodes accented entities", () => {
    expect(decodeHtml("F&uuml;rst-Leopold-Platz 1")).toBe("Fürst-Leopold-Platz 1");
  });
});

describe("rules v5 — whose address is it", () => {
  const block = (html: string) => extractTextLocations(html);
  it("drops addresses printed for a differently named organisation", () => {
    const oup = block(`<p>Oxford International AQA Examinations (registered address: Oxford University Press, Great Clarendon Street, Oxford, England, OX2 6DP)</p>`);
    expect(oup.length).toBeGreaterThan(0);
    expect(oup.every((loc) => isThirdPartyAddress(loc, "AQA", "www.aqa.org.uk"))).toBe(true);
    const vendor = block(`<p>breezy.hr, Breezy HR, Inc., 1534 Oak St #301, Jacksonville, FL 32204</p>`);
    expect(vendor.every((loc) => isThirdPartyAddress(loc, "Open LMS", "ltgplc.com"))).toBe(true);
  });
  it("keeps the exhibitor's own and unnamed addresses", () => {
    const aws = block(`<p>Amazon.com Legal Department, 410 Terry Avenue North, Seattle, WA 98109-5210, USA</p>`);
    expect(aws.some((loc) => !isThirdPartyAddress(loc, "Amazon Web Services EMEA Sarl, UK Branch", "aws.amazon.com"))).toBe(true);
    const magma = block(`<p>Postal address: Magma Maths, Labs House, 15-19 Bloomsbury Way, London WC1A 2TH</p>`);
    expect(magma.some((loc) => !isThirdPartyAddress(loc, "Radish Education UK Ltd TA Magma Maths", "www.magmamaths.co.uk"))).toBe(true);
  });
});
