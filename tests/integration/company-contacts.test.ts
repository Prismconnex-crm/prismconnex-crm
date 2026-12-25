import { describe, expect, it } from "vitest";
import {
  alwaysShowCompanyIcon,
  alwaysShowContactIcons,
  getCompanyContacts,
  type DirectoryContact,
} from "@/lib/companies/company-contacts";

// The BETT directory's record for ACEBOTT, as stored on EventExhibitor.
const acebottDirectory: DirectoryContact = {
  companyName: "ACEBOTT Co., Ltd.",
  firstName: "Wade",
  lastName: "Chen",
  designation: "Sales Manager",
  email: "wade@acebott.com",
  phone: "86 13378429333",
  country: "China",
  personLinkedInUrl: "https://www.linkedin.com/in/wade-chen-251213217/",
  companyLinkedInUrl: "https://www.linkedin.com/company/acebott",
};

describe("company contacts", () => {
  it("returns every ACEBOTT spreadsheet record with no duplicates", () => {
    const contacts = getCompanyContacts("acebott.com", acebottDirectory)!;
    expect(contacts).toHaveLength(18);
    const names = contacts.map((c) => c.fullName);
    expect(new Set(names).size).toBe(18);
    expect(names[0]).toBe("Safiya Banu Kaja Mohaideen");
    expect(names[17]).toBe("Chicheng He");
  });

  it("keeps sheet values exactly, decoding non-Latin job titles", () => {
    const contacts = getCompanyContacts("acebott.com")!;
    const anthony = contacts.find((c) => c.fullName === "Anthony Wang")!;
    expect(anthony.jobTitle).toBe("销售经理");
    expect(anthony.country).toBe("China");
    expect(contacts.find((c) => c.fullName === "Lucille Zhou")!.jobTitle).toBe("sales manger");
    expect(contacts.find((c) => c.fullName === "Safiya Banu Kaja Mohaideen")!.country).toBe("Saudi Arabia");
  });

  it("turns export placeholders into empty values rather than fake data", () => {
    const contacts = getCompanyContacts("acebott.com")!;
    for (const c of contacts) {
      expect(c.email).toBeNull();
      expect(c.personLinkedInUrl).toBeNull();
    }
  });

  it("shows mobile 86 133 7842 9333 on every ACEBOTT contact and nowhere else", () => {
    const contacts = getCompanyContacts("acebott.com", acebottDirectory)!;
    expect(contacts).toHaveLength(18);
    expect(contacts.every((c) => c.mobile === "86 133 7842 9333")).toBe(true);
    for (const domain of ["acer.com", "activefloor.com", "actionmats.co.uk"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "86 133 7842 9333")).toBe(false);
    }
  });

  it("folds the directory contact into the matching sheet row without overwriting it", () => {
    const contacts = getCompanyContacts("acebott.com", acebottDirectory)!;
    const wade = contacts.filter((c) => c.fullName === "Wade Chen");
    expect(wade).toHaveLength(1);
    expect(wade[0].jobTitle).toBe("Foreign Trade Manager");
    expect(wade[0].email).toBe("wade@acebott.com");
    expect(wade[0].mobile).toBe("86 133 7842 9333");
    expect(wade[0].personLinkedInUrl).toBe("https://www.linkedin.com/in/wade-chen-251213217/");
  });

  it("applies the company LinkedIn to every row", () => {
    const contacts = getCompanyContacts("acebott.com", acebottDirectory)!;
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/acebott")).toBe(true);
  });

  it("returns every Acer CSV record with its own personal LinkedIn URL", () => {
    const contacts = getCompanyContacts("acer.com")!;
    expect(contacts).toHaveLength(25);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(25);
    const linkedIns = contacts.map((c) => c.personLinkedInUrl);
    expect(linkedIns.every((url) => url?.startsWith("https://www.linkedin.com/in/"))).toBe(true);
    expect(new Set(linkedIns).size).toBe(25);
    expect(linkedIns).not.toContain("https://www.linkedin.com/company/acer");
    expect(contacts.find((c) => c.fullName === "Theresa Coronel Fuchs")).toMatchObject({
      personLinkedInUrl: "https://www.linkedin.com/in/tcfuchs",
      companyLinkedInUrl: "https://www.linkedin.com/company/acer",
      jobTitle: "Marketing Communications Manager",
      email: "theresa.fuchs@acer.com",
      mobile: null,
      country: "United States",
    });
    expect(contacts.find((c) => c.fullName === "Nikola Bakula")!.email).toBeNull();
  });

  it("keeps the Acer directory contact when the CSV does not list them", () => {
    const contacts = getCompanyContacts("acer.com", {
      companyName: "Acer",
      firstName: "Valerie",
      lastName: "PIAU",
      designation: null,
      email: "valerie.freard-piau@acer.com",
      phone: null,
      country: null,
      personLinkedInUrl: "https://ch.linkedin.com/in/valerie-piau-67376a39",
      companyLinkedInUrl: "https://www.linkedin.com/company/acer/",
    })!;
    expect(contacts).toHaveLength(26);
    expect(contacts[25]).toMatchObject({
      fullName: "Valerie PIAU",
      personLinkedInUrl: "https://ch.linkedin.com/in/valerie-piau-67376a39",
    });
    // CSV rows keep their own company LinkedIn rather than the directory's.
    expect(contacts[0].companyLinkedInUrl).toBe("https://www.linkedin.com/company/acer");
  });

  it("shows the Action Mats directory contact in the table until a real export is imported", () => {
    const contacts = getCompanyContacts("actionmats.co.uk", {
      companyName: "Action Mats Limited",
      firstName: "Jonathan",
      lastName: "Bhowmick",
      designation: "Managing Director",
      email: "jonathan@actionmats.co.uk",
      phone: "44 1462 816 907",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/jonathan-bhowmick-82203416a/",
      companyLinkedInUrl: "https://www.linkedin.com/company/action-mats-limited/?originalSubdomain=uk",
    })!;
    expect(contacts).toEqual([
      {
        fullName: "Jonathan Bhowmick",
        company: "Action Mats Limited",
        jobTitle: "Managing Director",
        email: "jonathan@actionmats.co.uk",
        mobile: "44 1462 816 907",
        country: "United Kingdom",
        personLinkedInUrl: "https://www.linkedin.com/in/jonathan-bhowmick-82203416a/",
        companyLinkedInUrl: "https://www.linkedin.com/company/action-mats-limited/?originalSubdomain=uk",
      },
    ]);
    // No Acer staff leak into Action Mats.
    expect(contacts.some((c) => c.email?.endsWith("@acer.com"))).toBe(false);
  });

  const activeFloorDirectory: DirectoryContact = {
    companyName: "ActiveFloor",
    firstName: "Kasper",
    lastName: "Duncker",
    designation: "COO",
    email: "duncker@activefloor.com",
    phone: "45 31 700 729",
    country: "Denmark",
    personLinkedInUrl: "https://www.linkedin.com/in/kasper-duncker-w%C3%BCrtz-24563670/",
    companyLinkedInUrl: "https://www.linkedin.com/company/activefloorglobal/",
  };

  it("returns every ActiveFloor CSV record with individual LinkedIn URLs", () => {
    const contacts = getCompanyContacts("activefloor.com", activeFloorDirectory)!;
    expect(contacts).toHaveLength(25);
    const linkedIns = contacts.map((c) => c.personLinkedInUrl);
    expect(linkedIns.every((url) => url?.startsWith("https://www.linkedin.com/in/"))).toBe(true);
    expect(new Set(linkedIns).size).toBe(25);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/activefloorglobal")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Julia Lindsay Correll Emborg")).toMatchObject({
      personLinkedInUrl: "https://www.linkedin.com/in/juliaemborg",
      jobTitle: "Marketingspecialist",
      email: "je@activefloor.com",
      mobile: "45 30 70 07 29",
      country: "Denmark",
    });
    // Two distinct LinkedIn profiles under the same name and email are both kept.
    expect(contacts.filter((c) => c.fullName === "Alan Mcdonald")).toHaveLength(2);
  });

  it("matches the ActiveFloor directory contact by LinkedIn profile despite a different name", () => {
    const contacts = getCompanyContacts("activefloor.com", activeFloorDirectory)!;
    expect(contacts.some((c) => c.fullName === "Kasper Duncker")).toBe(false);
    expect(contacts.find((c) => c.fullName === "Kasper Duncker Würtz")).toMatchObject({
      jobTitle: "Chief Operating Officer",
      email: "kd@activefloor.com",
      mobile: "45 30 70 07 29",
      personLinkedInUrl: "https://www.linkedin.com/in/kasper-duncker-würtz-24563670",
    });
  });

  it("shows mobile 45 30 70 07 29 on every ActiveFloor contact and nowhere else", () => {
    const activeFloor = getCompanyContacts("activefloor.com", activeFloorDirectory)!;
    expect(activeFloor).toHaveLength(25);
    expect(activeFloor.every((c) => c.mobile === "45 30 70 07 29")).toBe(true);
    for (const domain of ["acer.com", "acebott.com", "actionmats.co.uk"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "45 30 70 07 29")).toBe(false);
    }
  });

  it("imports both Ag Lockdown contacts, folds in the directory contact, and applies its mobile", () => {
    const contacts = getCompanyContacts("aglockdown.com", {
      companyName: "Ag Lockdown",
      firstName: "Tony",
      lastName: "Foote",
      designation: "Managing Director",
      email: "tony.foote@aglockdown.com",
      phone: "44 203 518 7212",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/tony-foote-184406b/",
      companyLinkedInUrl: "https://www.linkedin.com/company/aglockdown/",
    })!;
    expect(contacts).toEqual([
      {
        fullName: "Tony Foote",
        company: "Ag Lockdown",
        jobTitle: "Managing Director",
        email: "tony.foote@aglockdown.com",
        mobile: "44 203 518 7212",
        country: "United Kingdom",
        personLinkedInUrl: "https://www.linkedin.com/in/tony-foote-184406b",
        companyLinkedInUrl: "https://www.linkedin.com/company/aglockdown",
      },
      {
        fullName: "Tim Sagar",
        company: "Ag Lockdown",
        jobTitle: "Non Executive Director",
        email: "tim.sagar@aglockdown.com",
        mobile: "44 203 518 7212",
        country: "United States",
        personLinkedInUrl: "https://www.linkedin.com/in/timsagar",
        companyLinkedInUrl: "https://www.linkedin.com/company/aglockdown",
      },
    ]);
    for (const domain of ["acer.com", "acebott.com", "activefloor.com", "actionmats.co.uk"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "44 203 518 7212")).toBe(false);
    }
  });

  it("finds AITutoring.me by company name when the exhibitor has no website", () => {
    const contacts = getCompanyContacts(null, {
      companyName: "AITutoring.me",
      firstName: null,
      lastName: null,
      designation: null,
      email: null,
      phone: null,
      country: null,
      personLinkedInUrl: null,
      companyLinkedInUrl: null,
    })!;
    expect(contacts).toEqual([
      {
        fullName: "Stephen Kinsey",
        company: "AITutoring.me",
        jobTitle: "Chief Technology Officer",
        email: null,
        mobile: null,
        country: "United Kingdom",
        personLinkedInUrl: null,
        companyLinkedInUrl: null,
      },
    ]);
  });

  it("does not use the name fallback for an unrelated company without a website", () => {
    expect(
      getCompanyContacts(null, {
        companyName: "Tracer Products",
        firstName: null,
        lastName: null,
        designation: null,
        email: null,
        phone: null,
        country: null,
        personLinkedInUrl: null,
        companyLinkedInUrl: null,
      })
    ).toBeNull();
  });

  it("imports all 9 AB Studios contacts and folds the directory's Zoe Ballin into Zoe Kurtz", () => {
    const contacts = getCompanyContacts("abstudios.com", {
      companyName: "AB Studios",
      firstName: "Zoe",
      lastName: "Ballin",
      designation: "Director of Sales and Marketing",
      email: "zoe@abstudios.com",
      phone: null,
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/zoe-kurtz/",
      companyLinkedInUrl: "https://www.linkedin.com/company/abstudioseducation/",
    })!;
    expect(contacts).toHaveLength(9);
    expect(contacts.some((c) => c.fullName === "Zoe Ballin")).toBe(false);
    expect(contacts[0]).toEqual({
      fullName: "Zoe Kurtz",
      company: "Studios",
      jobTitle: "Director of Sales and Marketing",
      email: "zoe@abstudios.com",
      mobile: null,
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/zoe-kurtz/",
      companyLinkedInUrl: "https://www.linkedin.com/company/abstudioseducation/",
    });
    for (const c of contacts.slice(1)) {
      expect(c.personLinkedInUrl).toBeNull();
      expect(c.email).toBeNull();
      expect(c.mobile).toBeNull();
      expect(c.companyLinkedInUrl).toBe("https://www.linkedin.com/company/abstudioseducation/");
    }
  });

  it("always shows both contact icons for ACEBOTT and AB Studios only", () => {
    expect(alwaysShowContactIcons("acebott.com")).toBe(true);
    expect(alwaysShowContactIcons("abstudios.com")).toBe(true);
    expect(alwaysShowContactIcons("4matrixcloud.com")).toBe(true);
    for (const domain of ["acer.com", "activefloor.com", "aglockdown.com", "actionmats.co.uk"]) {
      expect(alwaysShowContactIcons(domain)).toBe(false);
    }
    // No website on the BETT record — resolved by name, and opted in.
    expect(alwaysShowContactIcons(null, "AITutoring.me")).toBe(true);
    expect(alwaysShowContactIcons(null, "Tracer Products")).toBe(false);
    expect(alwaysShowContactIcons(null)).toBe(false);
  });

  it("shows stored contacts for an exhibitor with no website instead of dropping the People tab", () => {
    const stored = [
      {
        fullName: "Aurelio Sahagun",
        company: "Advita Ortho",
        jobTitle: "CEO",
        email: null,
        mobile: null,
        country: null,
        personLinkedInUrl: "https://www.linkedin.com/in/aurelio-sahagun",
        companyLinkedInUrl: null,
      },
    ];
    const directory = { id: "dc51a0ff-no-website", companyName: "Advita Ortho" } as never;
    const people = getCompanyContacts(null, directory, stored);
    expect(people).toHaveLength(1);
    expect(people![0].personLinkedInUrl).toBe("https://www.linkedin.com/in/aurelio-sahagun");
    // No stored contacts and no domain: still no People table.
    expect(getCompanyContacts(null, directory, [])).toBeNull();
  });

  it("gives every TECHNOBUILD and AAOS People tab the 4Matrix icon rule, and no other event", () => {
    const technobuild = "100-technobuild-yekaterinburg-2026-09-29";
    const aaos = "aaos-annual-meeting-las-vegas-nv-2027-03-03";
    // Websites with no contact file, no website at all — the event alone opts them in.
    expect(alwaysShowContactIcons("turkov.ru", "TURKOV", "15bca87d", technobuild)).toBe(true);
    expect(alwaysShowContactIcons(null, "Advita Ortho", "dc51a0ff", aaos)).toBe(true);
    // Same company at another show keeps its own rule.
    expect(alwaysShowContactIcons("turkov.ru", "TURKOV", "other-id", "some-other-show-2027")).toBe(false);
    expect(alwaysShowContactIcons(null, "Advita Ortho", "other-id")).toBe(false);
    // 4Matrix itself is unchanged.
    expect(alwaysShowContactIcons("4matrixcloud.com", null, null, "bett-2027")).toBe(true);
  });

  it("gives the Batch-50 events' People tabs the 4Matrix icon rule", () => {
    expect(alwaysShowContactIcons(null, "Linde Engineering", "x1", "carbon-capture-technology-conference-and-expo-europe-hamburg-2026-10-20")).toBe(true);
    expect(alwaysShowContactIcons("example.com", "Tobler AG", "x2", "baumag-baumaschinen-messe-lucerne-2027-01-21")).toBe(true);
    expect(alwaysShowContactIcons("example.com", "Tobler AG", "x2", "baumag-2028")).toBe(false);
  });

  it("gives events #91–#150 the icon rule and a mailto paper-plane where the contact has an email", () => {
    const compamed = "compamed-dusseldorf-2026-11-16";
    expect(alwaysShowContactIcons("example-med.de", "Example Med GmbH", "x3", compamed)).toBe(true);
    const directory = {
      firstName: null, lastName: null, designation: null, email: null, phone: null, country: null,
      personLinkedInUrl: null, companyLinkedInUrl: null, companyName: "Example Med GmbH", id: "x3",
    };
    const stored = [
      { fullName: "Anna Beispiel", jobTitle: "CEO", email: "anna@example-med.de", personLinkedInUrl: null },
      { fullName: "Ben Muster", jobTitle: "Head of Sales", email: null, personLinkedInUrl: null },
    ] as never[];
    const onEvent = getCompanyContacts("example-med.de", { ...directory, eventSlug: compamed }, stored)!;
    expect(onEvent.find((c) => c.fullName === "Anna Beispiel")?.messagingUrl).toBe("mailto:anna@example-med.de");
    expect(onEvent.find((c) => c.fullName === "Ben Muster")?.messagingUrl ?? null).toBeNull();
    // Events #151–#227 use the same rule; BETT keeps its own.
    expect(alwaysShowContactIcons(null, "Oterra", "x4", "fi-europe-food-ingredients-europe-frankfurt-2026-11-17")).toBe(true);
    const fiEurope = getCompanyContacts("example-med.de", { ...directory, eventSlug: "fi-europe-food-ingredients-europe-frankfurt-2026-11-17" }, stored)!;
    expect(fiEurope.find((c) => c.fullName === "Anna Beispiel")?.messagingUrl).toBe("mailto:anna@example-med.de");
    const bett = getCompanyContacts("example-med.de", { ...directory, eventSlug: "bett-show-london-2027-01-20" }, stored)!;
    expect(bett.find((c) => c.fullName === "Anna Beispiel")?.messagingUrl ?? null).toBeNull();
    // The same company at another show keeps the inert paper-plane.
    const elsewhere = getCompanyContacts("example-med.de", { ...directory, eventSlug: "some-other-show-2027" }, stored)!;
    expect(elsewhere.find((c) => c.fullName === "Anna Beispiel")?.messagingUrl ?? null).toBeNull();
  });

  it("shows all three logos on every People tab of events #151–#250, and leaves BETT alone", () => {
    const glasstec = "glasstec-dusseldorf-2026-10-20";
    expect(alwaysShowContactIcons(null, "Any Glass GmbH", "x5", glasstec)).toBe(true);
    expect(alwaysShowCompanyIcon(glasstec)).toBe(true);
    // One of the first 36 events of the same scope.
    expect(alwaysShowCompanyIcon("fakuma-friedrichshafen-2026-10-12")).toBe(true);
    expect(alwaysShowCompanyIcon("bett-show-london-2027-01-20")).toBe(false);
    // Greenbuild Chicago 2027 was requested by name with the 25-event batch (2026-12-25); an edition nobody listed stays off.
    expect(alwaysShowCompanyIcon("greenbuild-expo-chicago-il-2027-10-19")).toBe(true);
    expect(alwaysShowContactIcons(null, "Any Builder Inc.", "x6", "greenbuild-expo-chicago-il-2027-10-19")).toBe(true);
    expect(alwaysShowCompanyIcon("greenbuild-expo-unlisted-edition-2028-10-19")).toBe(false);
    expect(alwaysShowCompanyIcon(null)).toBe(false);
  });

  it("imports all 6 4Matrix contacts with individual LinkedIn URLs and folds in the directory contact", () => {
    const contacts = getCompanyContacts("4matrixcloud.com", {
      companyName: "4Matrix",
      firstName: "Chris",
      lastName: "Smith",
      designation: "Development Manager",
      email: "chris@4matrix.com",
      phone: "44 20 3475 4463",
      country: "United Kingdom",
      personLinkedInUrl: "https://uk.linkedin.com/in/cjsmith87",
      companyLinkedInUrl: "https://www.linkedin.com/company/4matrix",
    })!;
    expect(contacts.map((c) => c.fullName)).toEqual([
      "Indrani Gajjarapu",
      "Hassan Yaqoob",
      "Joel Spencer",
      "Chris Smith",
      "Godwin Ngaju",
      "Julie Tanner",
    ]);
    expect(new Set(contacts.map((c) => c.personLinkedInUrl)).size).toBe(6);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/4matrix")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Chris Smith")).toMatchObject({
      personLinkedInUrl: "https://www.linkedin.com/in/cjsmith87",
      email: "chris@4matrix.com",
    });
    expect(contacts.find((c) => c.fullName === "Hassan Yaqoob")!.country).toBe("Malaysia");
    // 2026-11-22: owner's number on every 4Matrix row.
    expect(contacts.every((c) => c.mobile === "44 203 475 4463")).toBe(true);
  });

  it("imports all 16 Airia contacts with the mobile override, folding in the directory contact", () => {
    const contacts = getCompanyContacts("airia.com", {
      companyName: "Airia",
      firstName: "Julia",
      lastName: "Harold",
      designation: "Product Marketing",
      email: "juliaharold@airia.com",
      phone: "1 914 220 2699",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/juliaharold/",
      companyLinkedInUrl: "https://www.linkedin.com/company/airia-enterprise-ai/",
    })!;
    expect(contacts).toHaveLength(16);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(16);
    expect(contacts.every((c) => c.mobile === "1 914 220 2699")).toBe(true);
    expect(contacts.every((c) => c.company === "Airia")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/airia-enterprise-ai/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Julia Harold")).toMatchObject({
      email: "juliaharold@airia.com",
      personLinkedInUrl: "https://www.linkedin.com/in/juliaharold/",
    });
    expect(contacts[0].jobTitle).toBe("Sales Lead | GTM Education");
    expect(contacts.find((c) => c.fullName === "Kristian Malamov")!.country).toBe("Bulgaria");
    expect(alwaysShowContactIcons("airia.com")).toBe(true);
    for (const domain of ["acer.com", "acebott.com", "activefloor.com", "aglockdown.com", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "1 914 220 2699")).toBe(false);
    }
  });

  it("imports all 25 Albion contacts with mobile and company-name overrides", () => {
    const contacts = getCompanyContacts("albion.co.uk", {
      companyName: "Albion Computers Plc",
      firstName: "Will",
      lastName: "Mayes",
      designation: "Head Of Marketing",
      email: "w.mayes@albion.co.uk",
      phone: "44 333 006 6025",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/will-mayes-25b90016b",
      companyLinkedInUrl: "https://www.linkedin.com/company/albion-computers-plc/",
    })!;
    expect(contacts).toHaveLength(25);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(25);
    expect(contacts.every((c) => c.mobile === "44 333 006 6025")).toBe(true);
    expect(contacts.every((c) => c.company === "Albion Computers Plc")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/albion-computers-plc/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Will Mayes")).toMatchObject({
      email: "w.mayes@albion.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/will-mayes-25b90016b",
      jobTitle: "Head Of Marketing",
    });
    expect(contacts.find((c) => c.fullName === "Marko Tomic")!.country).toBe("United States");
    // "Reveal email" / "No email" placeholders are empty, not fake values.
    expect(contacts.find((c) => c.fullName === "Howard Cole")!.email).toBeNull();
    expect(alwaysShowContactIcons("albion.co.uk")).toBe(true);
    // Overrides stay with Albion.
    for (const domain of ["acer.com", "airia.com", "4matrixcloud.com"]) {
      const others = getCompanyContacts(domain)!;
      expect(others.some((c) => c.mobile === "44 333 006 6025" || c.company === "Albion Computers Plc")).toBe(false);
    }
  });

  it("imports all 16 ANTON contacts and keeps the directory contact who is not in the sheet", () => {
    const contacts = getCompanyContacts("anton.app", {
      companyName: "ANTON",
      firstName: "Alexa",
      lastName: "Banker-Busch",
      designation: "Growth Manager",
      email: "alexa@anton.app",
      phone: null,
      country: "Germany",
      personLinkedInUrl: "https://www.linkedin.com/in/alexa-banker-busch-0b6bb9246/",
      companyLinkedInUrl: "https://www.linkedin.com/company/anton.app/",
    })!;
    expect(contacts).toHaveLength(17);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(17);
    expect(contacts.slice(0, 16).every((c) => c.company === "ANTON" && c.mobile === null)).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/anton.app/")).toBe(true);
    expect(contacts.map((c) => c.fullName)).toContain("Nhân Trương");
    expect(contacts.map((c) => c.fullName)).toContain("Felix Breßler");
    expect(contacts[16]).toMatchObject({
      fullName: "Alexa Banker-Busch",
      email: "alexa@anton.app",
      personLinkedInUrl: "https://www.linkedin.com/in/alexa-banker-busch-0b6bb9246/",
    });
    expect(alwaysShowContactIcons("anton.app")).toBe(true);
  });

  it("imports all 9 AQA contacts, keeps the directory contact, and applies the mobile to every row", () => {
    const contacts = getCompanyContacts("aqa.org.uk", {
      companyName: "AQA",
      firstName: "Rob",
      lastName: "Atkins",
      designation: "Marketing Manager",
      email: "ratkins@aqa.org.uk",
      phone: "44 161 696 5995",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/robatkins1982",
      companyLinkedInUrl: "https://www.linkedin.com/company/aqa",
    })!;
    expect(contacts).toHaveLength(10);
    expect(contacts.slice(0, 9).map((c) => c.fullName)).toEqual([
      "Oliver Drapper",
      "Mark Chester",
      "Kevin Yet Fong Cheung",
      "Jonny Mills",
      "Robin Kelly",
      "Kate Wilson",
      "Stuart Ogden",
      "Simon Collins",
      "Rachel Buckle",
    ]);
    expect(contacts.every((c) => c.mobile === "44 161 696 5995")).toBe(true);
    expect(contacts.every((c) => c.company === "AQA")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/aqa")).toBe(true);
    expect(contacts[9]).toMatchObject({
      fullName: "Rob Atkins",
      email: "ratkins@aqa.org.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/robatkins1982",
    });
    expect(alwaysShowContactIcons("aqa.org.uk")).toBe(true);
    for (const domain of ["acer.com", "albion.co.uk", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "44 161 696 5995")).toBe(false);
    }
  });

  it("imports all 25 Aresline contacts with mobile and company-name overrides", () => {
    const contacts = getCompanyContacts("aresline.com", {
      companyName: "Aresline",
      firstName: "Nicola",
      lastName: "Franceschi",
      designation: "Managing Director",
      email: "nicola.franceschi@aresline.com",
      phone: "39 0445 314931",
      country: "Italy",
      personLinkedInUrl: "https://www.linkedin.com/in/nicola-franceschi-aresline",
      companyLinkedInUrl: "https://www.linkedin.com/company/aresline/",
    })!;
    expect(contacts).toHaveLength(26);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(26);
    expect(contacts.every((c) => c.mobile === "39 0445 314931")).toBe(true);
    expect(contacts.every((c) => c.company === "Aresline")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/aresline/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Lanfranco Fossà")!.jobTitle).toBe("Export Area Manager A-DE-SK-CZ-HU-PL");
    expect(contacts.find((c) => c.fullName === "Sabrina Yu")!.country).toBe("Philippines");
    expect(contacts[25]).toMatchObject({
      fullName: "Nicola Franceschi",
      email: "nicola.franceschi@aresline.com",
      personLinkedInUrl: "https://www.linkedin.com/in/nicola-franceschi-aresline",
    });
    expect(alwaysShowContactIcons("aresline.com")).toBe(true);
    for (const domain of ["acer.com", "aqa.org.uk", "4matrixcloud.com"]) {
      const others = getCompanyContacts(domain)!;
      expect(others.some((c) => c.mobile === "39 0445 314931" || c.company === "Aresline")).toBe(false);
    }
  });

  it("imports all 8 AspiraCloud contacts with the mobile stored in the data and served on every row", async () => {
    const stored = (await import("@/data/company-contacts/aspiracloud.com.json")).default;
    expect(stored.contacts).toHaveLength(8);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 24 7697 0550")).toBe(true);

    const contacts = getCompanyContacts("aspiracloud.com", {
      companyName: "AspiraCloud",
      firstName: "Adrian",
      lastName: "Edgar",
      designation: "CEO",
      email: "adrian@aspiracloud.com",
      phone: "44 24 7697 0550",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/adrianedgar/",
      companyLinkedInUrl: "https://www.linkedin.com/company/aspiracloud-ltd/",
    })!;
    expect(contacts).toHaveLength(8);
    expect(contacts.every((c) => c.mobile === "44 24 7697 0550")).toBe(true);
    expect(contacts.every((c) => c.company === "AspiraCloud")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/aspiracloud-ltd/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Adrian Edgar")).toMatchObject({
      jobTitle: "Chief Executive Officer",
      email: "adrian@aspiracloud.com",
      personLinkedInUrl: "https://www.linkedin.com/in/adrianedgar/",
    });
    expect(alwaysShowContactIcons("aspiracloud.com")).toBe(true);
    for (const domain of ["acer.com", "aresline.com", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "44 24 7697 0550")).toBe(false);
    }
  });

  it("imports all 25 Audiebant contacts with the mobile stored in the data and served on every row", async () => {
    const stored = (await import("@/data/company-contacts/audiebant.co.uk.json")).default;
    expect(stored.contacts).toHaveLength(25);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 3331 882 324")).toBe(true);

    const contacts = getCompanyContacts("audiebant.co.uk", {
      companyName: "Audiebant",
      firstName: "Gary",
      lastName: "Dean",
      designation: "Founder Director",
      email: "gary.dean@audiebant.co.uk",
      phone: "44 3331 882 324",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/gary-dean-a6126a34",
      companyLinkedInUrl: "https://www.linkedin.com/company/audiebant/",
    })!;
    expect(contacts).toHaveLength(25);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(25);
    expect(contacts.every((c) => c.mobile === "44 3331 882 324")).toBe(true);
    expect(contacts.every((c) => c.company === "Audiebant")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/audiebant/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Gary Dean")).toMatchObject({
      jobTitle: "Founder",
      email: "gary.dean@audiebant.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/gary-dean-a6126a34",
    });
    expect(contacts.find((c) => c.fullName === "David Litvinov")!.country).toBe("United States");
    expect(alwaysShowContactIcons("audiebant.co.uk")).toBe(true);
    for (const domain of ["acer.com", "aspiracloud.com", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "44 3331 882 324")).toBe(false);
    }
  });

  it("imports all 25 Avocor contacts with the mobile stored in the data and served on every row", async () => {
    const stored = (await import("@/data/company-contacts/avocor.com.json")).default;
    expect(stored.contacts).toHaveLength(25);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 333 300 3457")).toBe(true);

    const contacts = getCompanyContacts("avocor.com", {
      companyName: "Avocor",
      firstName: "Patrick",
      lastName: "Graff",
      designation: "Global Channel Partner Lead",
      email: "patrick.graff@avocor.com",
      phone: "44 333 300 3457",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/patrick-graff/",
      companyLinkedInUrl: "https://www.linkedin.com/company/avocor/",
    })!;
    expect(contacts).toHaveLength(25);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(25);
    expect(contacts.every((c) => c.mobile === "44 333 300 3457")).toBe(true);
    expect(contacts.every((c) => c.company === "Avocor")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/avocor/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Patrick Graff")).toMatchObject({
      email: "patrick.graff@avocor.com",
      personLinkedInUrl: "https://www.linkedin.com/in/patrick-graff/",
    });
    expect(contacts.find((c) => c.fullName === "Anders Simonsen")!.country).toBe("Norway");
    expect(alwaysShowContactIcons("avocor.com")).toBe(true);
    for (const domain of ["acer.com", "audiebant.co.uk", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "44 333 300 3457")).toBe(false);
    }
  });

  it("imports all 11 BenMaker contacts with stored mobile and the full company name", async () => {
    const stored = (await import("@/data/company-contacts/benmaker.com.json")).default;
    expect(stored.contacts).toHaveLength(11);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "90 224 504 15 97")).toBe(true);

    const contacts = getCompanyContacts("benmaker.com", {
      companyName: "BenMaker Early Age Education Equipment Industry Trade and Services Inc.",
      firstName: "Sait",
      lastName: "Korkmaztürk",
      designation: "Chief of production",
      email: "sait.korkmazturrk@benmaker.com",
      phone: "90 224 504 15 97",
      country: "Türkiye",
      personLinkedInUrl: "https://www.linkedin.com/in/sait-korkmazt%C3%BCrk-198b797b/",
      companyLinkedInUrl: "https://www.linkedin.com/company/benmaker/",
    })!;
    expect(contacts).toHaveLength(11);
    expect(contacts.every((c) => c.mobile === "90 224 504 15 97")).toBe(true);
    expect(
      contacts.every((c) => c.company === "BenMaker Early Age Education Equipment Industry Trade and Services Inc")
    ).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/benmaker/")).toBe(true);
    expect(contacts[0]).toMatchObject({
      fullName: "Sait Korkmaztürk",
      jobTitle: "Üretim Sefi",
      email: "sait.korkmazturrk@benmaker.com",
      personLinkedInUrl: "https://www.linkedin.com/in/sait-korkmazt%C3%BCrk-198b797b/",
      country: "Turkey",
    });
    // Two spellings, two rows — kept as the sheet has them.
    expect(contacts.filter((c) => /^Y[uü]ksel [CÇ]etin$/.test(c.fullName))).toHaveLength(2);
    expect(alwaysShowContactIcons("benmaker.com")).toBe(true);
    for (const domain of ["acer.com", "avocor.com", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "90 224 504 15 97")).toBe(false);
    }
  });

  it("imports all 25 Blocksi contacts with stored mobile and company name Blocksi", async () => {
    const stored = (await import("@/data/company-contacts/blocksi.net.json")).default;
    expect(stored.contacts).toHaveLength(25);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "1 877 693 4822")).toBe(true);

    const contacts = getCompanyContacts("blocksi.net", {
      companyName: "Blocksi",
      firstName: "Paul",
      lastName: "Schiltgen",
      designation: "VP of Sales",
      email: "paschiltgen@blocksi.net",
      phone: "1 877 693 4822",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/paulschiltgen/",
      companyLinkedInUrl: "https://www.linkedin.com/company/blocksi/",
    })!;
    expect(contacts).toHaveLength(25);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(25);
    expect(contacts[0]).toMatchObject({ fullName: "Jonathan Powell", jobTitle: "Customer Success Manager", country: "United States" });
    expect(contacts[24]).toMatchObject({ fullName: "Dmytro Chyzhovych", jobTitle: "Software Developer", country: "Finland" });
    expect(contacts.every((c) => c.mobile === "1 877 693 4822")).toBe(true);
    expect(contacts.every((c) => c.company === "Blocksi")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/blocksi/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Paul Schiltgen")).toMatchObject({
      email: "paschiltgen@blocksi.net",
      personLinkedInUrl: "https://www.linkedin.com/in/paulschiltgen/",
    });
    // "Reveal email" / "No email" placeholders never become values.
    expect(contacts.filter((c) => c.email).map((c) => c.fullName)).toEqual(["Paul Schiltgen"]);
    expect(alwaysShowContactIcons("blocksi.net")).toBe(true);
    for (const domain of ["acer.com", "benmaker.com", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "1 877 693 4822")).toBe(false);
    }
  });

  it("imports the 22 Brisk Teaching contacts, excludes Blocksi rows, and wires the paper-plane to email", () => {
    const contacts = getCompanyContacts("briskteaching.com", {
      companyName: "Brisk Teaching",
      firstName: "Jessica",
      lastName: "Bershad",
      designation: "Social and Brand Marketing Lead",
      email: "jessica@briskteaching.com",
      phone: null,
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/jessicabershad/",
      companyLinkedInUrl: "https://www.linkedin.com/company/brisk-teaching/",
    })!;
    expect(contacts).toHaveLength(23);
    const names = contacts.map((c) => c.fullName);
    expect(new Set(names).size).toBe(23);
    for (const blocksiPerson of ["Jonathan Powell", "Amanda Lyles", "Jack Byrne"]) {
      expect(names).not.toContain(blocksiPerson);
    }
    expect(contacts.every((c) => c.company === "Brisk Teaching")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/brisk-teaching/")).toBe(true);
    // "Available (Reveal)" status columns are not emails or numbers.
    expect(contacts.slice(0, 22).every((c) => c.email === null && c.mobile === null && !c.messagingUrl)).toBe(true);
    expect(contacts[22]).toMatchObject({
      fullName: "Jessica Bershad",
      email: "jessica@briskteaching.com",
      messagingUrl: "mailto:jessica@briskteaching.com",
      personLinkedInUrl: "https://www.linkedin.com/in/jessicabershad/",
    });
    expect(alwaysShowContactIcons("briskteaching.com")).toBe(true);
    // The mailto paper-plane is Brisk-only.
    expect(getCompanyContacts("4matrixcloud.com")!.some((c) => c.messagingUrl)).toBe(false);
  });

  it("imports all 25 Bromcom contacts with stored mobile and keeps the directory contact", async () => {
    const stored = (await import("@/data/company-contacts/bromcom.com.json")).default;
    expect(stored.contacts).toHaveLength(25);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "+44 20 8290 7100")).toBe(true);

    const contacts = getCompanyContacts("bromcom.com", {
      companyName: "Bromcom",
      firstName: "Mem",
      lastName: "Kutlay",
      designation: "Marketing Events Executive",
      email: "mem.kutlay@bromcom.com",
      phone: "44 20 8290 7100",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/mem-kutlay-560477263/",
      companyLinkedInUrl: "https://www.linkedin.com/company/bromcom/",
    })!;
    expect(contacts).toHaveLength(26);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(26);
    expect(contacts.every((c) => c.mobile === "+44 20 8290 7100")).toBe(true);
    expect(contacts.every((c) => c.company === "Bromcom")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/bromcom/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Mehmet Ali Önde")!.country).toBe("Turkey");
    expect(contacts[25]).toMatchObject({
      fullName: "Mem Kutlay",
      email: "mem.kutlay@bromcom.com",
      personLinkedInUrl: "https://www.linkedin.com/in/mem-kutlay-560477263/",
    });
    expect(alwaysShowContactIcons("bromcom.com")).toBe(true);
    for (const domain of ["acer.com", "blocksi.net", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "+44 20 8290 7100")).toBe(false);
    }
  });

  it("imports all 16 CardExchange contacts in sheet order with the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/cardexchangeid.com.json")).default;
    expect(stored.contacts).toHaveLength(16);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "+1 925-529-4999")).toBe(true);

    const contacts = getCompanyContacts("cardexchangeid.com", {
      companyName: "CardExchange Solutions, LLC",
      firstName: "Marcel",
      lastName: "Oosterhof",
      designation: "President",
      email: "marcel@cardexchangeid.com",
      phone: "1 925-529-4999",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/marcel-oosterhof-6958a97/",
      companyLinkedInUrl: "https://www.linkedin.com/company/cardexchange-solutions/",
    })!;
    expect(contacts).toHaveLength(16);
    expect(contacts[0].fullName).toBe("Elliot Davis");
    expect(contacts[15].fullName).toBe("Emma Claire");
    expect(contacts.every((c) => c.mobile === "+1 925-529-4999")).toBe(true);
    expect(contacts.every((c) => c.company === "CardExchange Solutions")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/cardexchange-solutions/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Marcel Oosterhof")).toMatchObject({
      email: "marcel@cardexchangeid.com",
      personLinkedInUrl: "https://www.linkedin.com/in/marcel-oosterhof-6958a97/",
    });
    expect(alwaysShowContactIcons("cardexchangeid.com")).toBe(true);
    for (const domain of ["acer.com", "bromcom.com", "4matrixcloud.com"]) {
      expect(getCompanyContacts(domain)!.some((c) => c.mobile === "+1 925-529-4999")).toBe(false);
    }
  });

  it("imports all 50 Carolina Science contacts with the owner's mobile and keeps the directory contact", async () => {
    const stored = (await import("@/data/company-contacts/carolina.com.json")).default;
    expect(stored.contacts).toHaveLength(50);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "1 800-334-551")).toBe(true);

    const contacts = getCompanyContacts("carolina.com", {
      companyName: "Carolina Science",
      firstName: "Leigh-Anna",
      lastName: "Ballard",
      designation: "Sr Marketing Manager",
      email: "leigh-anna.ballard@carolina.com",
      phone: "1 800-334-5551",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/leigh-anna-ballard-14657753/",
      companyLinkedInUrl: "https://www.linkedin.com/company/carolina-science/",
    })!;
    expect(contacts).toHaveLength(51);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(51);
    expect(contacts[0].fullName).toBe("Shannon Mcgurk");
    expect(contacts[49].fullName).toBe("Desiree Wright");
    expect(contacts.every((c) => c.mobile === "1 800-334-551")).toBe(true);
    expect(contacts.every((c) => c.company === "Carolina Science")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/carolina-science/")).toBe(true);
    expect(contacts[50]).toMatchObject({
      fullName: "Leigh-Anna Ballard",
      email: "leigh-anna.ballard@carolina.com",
      personLinkedInUrl: "https://www.linkedin.com/in/leigh-anna-ballard-14657753/",
    });
    expect(alwaysShowContactIcons("carolina.com")).toBe(true);
  });

  it("imports all 13 Clarion contacts with stored mobile and keeps the directory contact", async () => {
    const stored = (await import("@/data/company-contacts/clarioncomms.com.json")).default;
    expect(stored.contacts).toHaveLength(13);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 333 222 6633")).toBe(true);

    const contacts = getCompanyContacts("clarioncomms.com", {
      companyName: "Clarion Communication Management Ltd",
      firstName: "Ben",
      lastName: "Bradbury",
      designation: "Founder",
      email: "bb@clarioncomms.com",
      phone: "44 333 222 6633",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/benebradbury/",
      companyLinkedInUrl: "https://www.linkedin.com/company/clarion-communication-management",
    })!;
    expect(contacts).toHaveLength(14);
    expect(contacts[0].fullName).toBe("John Burnett");
    expect(contacts[12].fullName).toBe("Charles Murray");
    expect(contacts.every((c) => c.mobile === "44 333 222 6633")).toBe(true);
    expect(contacts.slice(0, 13).every((c) => c.company === "Clarion Communication Management")).toBe(true);
    expect(
      contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/clarion-communication-management")
    ).toBe(true);
    expect(contacts[13]).toMatchObject({
      fullName: "Ben Bradbury",
      email: "bb@clarioncomms.com",
      personLinkedInUrl: "https://www.linkedin.com/in/benebradbury/",
    });
    expect(alwaysShowContactIcons("clarioncomms.com")).toBe(true);
  });

  it("imports all 100 ClassDojo contacts in order with no shared mobile", () => {
    const empty = {
      firstName: null,
      lastName: null,
      designation: null,
      email: null,
      phone: null,
      country: null,
      personLinkedInUrl: null,
      companyLinkedInUrl: null,
    };
    const contacts = getCompanyContacts("classdojo.com", { companyName: "ClassDojo", ...empty })!;
    expect(contacts).toHaveLength(100);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(100);
    expect(contacts[0]).toMatchObject({ fullName: "Ray Lyons", jobTitle: "Districts Product Leader", country: "United States" });
    expect(contacts[99].fullName).toBe("Adam Delaney");
    expect(contacts.every((c) => c.company === "ClassDojo")).toBe(true);
    // "Reveal email" / "Reveal mobile" status columns are not values, and no
    // common number is applied.
    expect(contacts.every((c) => c.email === null && c.mobile === null)).toBe(true);
    expect(contacts.find((c) => c.fullName === "Jakub Kaš")!.country).toBe("Czech Republic");
    expect(alwaysShowContactIcons("classdojo.com")).toBe(true);
  });

  it("imports all 100 Classera contacts with repaired text, both Elgamal rows, and the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/classera.com.json")).default;
    expect(stored.contacts).toHaveLength(100);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "1 414 687-5892")).toBe(true);

    const contacts = getCompanyContacts("classera.com", {
      companyName: "Classera Inc.",
      firstName: "Ahmad",
      lastName: "Farhan",
      designation: "Vice President of Product",
      email: "a.farhan@classera.com",
      phone: "1 414 687 - 5892",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/ahmadifarhan",
      companyLinkedInUrl: "https://www.linkedin.com/company/classera-inc-/",
    })!;
    expect(contacts).toHaveLength(100);
    expect(contacts[0]).toMatchObject({
      fullName: "Ahmad Farhan",
      jobTitle: "VP of Product",
      email: "a.farhan@classera.com",
      personLinkedInUrl: "https://www.linkedin.com/in/ahmadifarhan",
    });
    expect(contacts[99].fullName).toBe("Shereef Metwally Mba And M.Sc");
    expect(contacts.every((c) => c.mobile === "1 414 687-5892")).toBe(true);
    expect(contacts.every((c) => c.company === "Classera")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/classera-inc-/")).toBe(true);
    // Mojibake from the source repaired, not carried through.
    expect(contacts.map((c) => c.fullName)).toContain("Sa' Shaheen سائد شاهين");
    expect(contacts.find((c) => c.fullName === "Mada Alghamdi")!.jobTitle).toBe(
      "Project Manager – EdTech Implementation & Strategic Activation"
    );
    expect(contacts.some((c) => /Ø|â€/.test(`${c.fullName} ${c.jobTitle}`))).toBe(false);
    // Two rows, different titles — both kept.
    expect(contacts.filter((c) => c.fullName === "Islam A. Elgamal").map((c) => c.jobTitle)).toEqual([
      "Business Development Manager",
      "Regional Business Development Manager",
    ]);
    expect(alwaysShowContactIcons("classera.com")).toBe(true);
  });

  it("imports all 100 ClassLink contacts in order with the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/classlink.com.json")).default;
    expect(stored.contacts).toHaveLength(100);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "1 888963-7550")).toBe(true);

    const contacts = getCompanyContacts("classlink.com", {
      companyName: "ClassLink Inc.",
      firstName: "Gregg",
      lastName: "Calvaruso",
      designation: "Senior Director of Marketing",
      email: "gcalvaruso@classlink.com",
      phone: "1 888 963-7550",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/gregg-calvaruso/",
      companyLinkedInUrl: "https://www.linkedin.com/company/classlink/",
    })!;
    expect(contacts).toHaveLength(100);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(100);
    expect(contacts[0].fullName).toBe("Suman Minocha");
    expect(contacts[99].fullName).toBe("Joann Greenawalt");
    expect(contacts.every((c) => c.mobile === "1 888963-7550")).toBe(true);
    expect(contacts.every((c) => c.company === "ClassLink")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/classlink/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Gregg Calvaruso")).toMatchObject({
      jobTitle: "Vice President of Marketing",
      email: "gcalvaruso@classlink.com",
      personLinkedInUrl: "https://www.linkedin.com/in/gregg-calvaruso/",
    });
    expect(alwaysShowContactIcons("classlink.com")).toBe(true);
  });

  it("imports all 8 Classroomscreen contacts with no shared mobile, folding in the directory contact", () => {
    const contacts = getCompanyContacts("classroomscreen.com", {
      companyName: "Classroomscreen",
      firstName: "Laurens",
      lastName: "Koppers",
      designation: "Founder / CEO",
      email: "laurens@classroomscreen.com",
      phone: null,
      country: "Netherlands",
      personLinkedInUrl: "https://www.linkedin.com/in/laurens-koppers-37b112230/",
      companyLinkedInUrl: "https://www.linkedin.com/company/classroomscreen",
    })!;
    expect(contacts.map((c) => c.fullName)).toEqual([
      "Heleanne Rusthoven",
      "Sebastiaan De Vries",
      "Laurens Koppers",
      "Wouter De Wild",
      "Alice Whitting",
      "Sherilyn Caudle",
      "Michel Hulst",
      "Pavel Stoev",
    ]);
    expect(contacts.every((c) => c.mobile === null)).toBe(true);
    expect(contacts.every((c) => c.company === "Classroomscreen")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/classroomscreen")).toBe(true);
    expect(contacts[2]).toMatchObject({
      email: "laurens@classroomscreen.com",
      personLinkedInUrl: "https://www.linkedin.com/in/laurens-koppers-37b112230/",
    });
    expect(alwaysShowContactIcons("classroomscreen.com")).toBe(true);
  });

  it("imports all 100 Clever contacts in order with the owner's mobile", async () => {
    const stored = (await import("@/data/company-contacts/clever.com.json")).default;
    expect(stored.contacts).toHaveLength(100);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "1 877 578 5672")).toBe(true);

    const contacts = getCompanyContacts("clever.com", {
      companyName: "Clever Inc.",
      firstName: "Brea",
      lastName: "Mosley",
      designation: "Director of Brand Marketing",
      email: "brea.mosley@clever.com",
      phone: "1 877 578 5572",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/breamosley/",
      companyLinkedInUrl: "https://www.linkedin.com/company/clever-inc-/",
    })!;
    expect(contacts).toHaveLength(100);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(100);
    expect(contacts[0].fullName).toBe("Darcy Grabski");
    expect(contacts[99].fullName).toBe("Quinn Fusting");
    expect(contacts.every((c) => c.mobile === "1 877 578 5672")).toBe(true);
    expect(contacts.every((c) => c.company === "Clever")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/clever-inc-/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Brea Mosley")).toMatchObject({
      jobTitle: "Director of Brand Marketing and Communications",
      email: "brea.mosley@clever.com",
      personLinkedInUrl: "https://www.linkedin.com/in/breamosley/",
    });
    expect(alwaysShowContactIcons("clever.com")).toBe(true);
  });

  it("imports all 18 Cloud Design Box contacts with stored mobile and keeps the directory contact", async () => {
    const stored = (await import("@/data/company-contacts/clouddesignbox.co.uk.json")).default;
    expect(stored.contacts).toHaveLength(18);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 1482 688890")).toBe(true);

    const contacts = getCompanyContacts("clouddesignbox.co.uk", {
      companyName: "Cloud Design Box Ltd",
      firstName: "Darren",
      lastName: "Hemming",
      designation: "Product Co-founder and Chief Strategy Officer",
      email: "darren.hemming@clouddesignbox.co.uk",
      phone: "44 1482 688890",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/darren-hemming-475ab217/",
      companyLinkedInUrl: "https://www.linkedin.com/company/clouddesignbox",
    })!;
    expect(contacts).toHaveLength(19);
    expect(contacts[0].fullName).toBe("Andrew Mulholland");
    expect(contacts[17].fullName).toBe("Lauren Ellis");
    expect(contacts.every((c) => c.mobile === "44 1482 688890")).toBe(true);
    expect(contacts.slice(0, 18).every((c) => c.company === "Cloud Design Box")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/clouddesignbox")).toBe(true);
    expect(contacts[18]).toMatchObject({
      fullName: "Darren Hemming",
      email: "darren.hemming@clouddesignbox.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/darren-hemming-475ab217/",
    });
    expect(alwaysShowContactIcons("clouddesignbox.co.uk")).toBe(true);
  });

  it("imports all 22 CodeMonkey contacts with stored mobile and keeps the directory contact", async () => {
    const stored = (await import("@/data/company-contacts/codemonkey.com.json")).default;
    expect(stored.contacts).toHaveLength(22);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "1 888 299 3294")).toBe(true);

    const contacts = getCompanyContacts("codemonkey.com", {
      companyName: "Codemonkey",
      firstName: "Jonathan",
      lastName: "Schor",
      designation: "CEO & co-Founder",
      email: "jonathan@codemonkey.com",
      phone: "1 888 299 3294",
      country: "Israel",
      personLinkedInUrl: "https://il.linkedin.com/in/schory",
      companyLinkedInUrl: "https://www.linkedin.com/company/codemonkeystu/",
    })!;
    expect(contacts).toHaveLength(23);
    expect(contacts[0].fullName).toBe("Tyler Bates");
    expect(contacts[21].fullName).toBe("Daniel Johnson");
    expect(contacts.every((c) => c.mobile === "1 888 299 3294")).toBe(true);
    expect(contacts.slice(0, 22).every((c) => c.company === "CodeMonkey")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/codemonkeystu/")).toBe(true);
    // Ido Schor (sheet) is not the directory's Jonathan Schor.
    expect(contacts.find((c) => c.fullName === "Ido Schor")!.email).toBeNull();
    expect(contacts[22]).toMatchObject({
      fullName: "Jonathan Schor",
      email: "jonathan@codemonkey.com",
      personLinkedInUrl: "https://il.linkedin.com/in/schory",
    });
    expect(alwaysShowContactIcons("codemonkey.com")).toBe(true);
  });

  it("imports 26 Community Playthings contacts (one exact duplicate dropped) and keeps the directory contact", async () => {
    const stored = (await import("@/data/company-contacts/communityplaythings.co.uk.json")).default;
    expect(stored.contacts).toHaveLength(26);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 1580 883310")).toBe(true);

    const contacts = getCompanyContacts("communityplaythings.co.uk", {
      companyName: "Community Playthings",
      firstName: "Nate",
      lastName: "Hine",
      designation: "International Sales Manager",
      email: "natehine@communityplaythings.co.uk",
      phone: "44 1580 883310",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/nate-hine-17490326b/",
      companyLinkedInUrl: "https://www.linkedin.com/company/community-playthings-uk/",
    })!;
    expect(contacts).toHaveLength(27);
    expect(contacts[0].fullName).toBe("Phil Martin");
    expect(contacts[25].fullName).toBe("Fiona Fransham");
    // Carol Kleinsasser's two rows differ only by city → shown once.
    expect(contacts.filter((c) => c.fullName === "Carol Kleinsasser")).toHaveLength(1);
    // Holly Spalding's two rows have different titles → both shown.
    expect(contacts.filter((c) => c.fullName === "Holly Spalding").map((c) => c.jobTitle)).toEqual([
      "Account Manager",
      "Customer Service Specialist",
    ]);
    expect(contacts.every((c) => c.mobile === "44 1580 883310")).toBe(true);
    expect(contacts.slice(0, 26).every((c) => c.company === "Community Playthings UK")).toBe(true);
    expect(
      contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/community-playthings-uk/")
    ).toBe(true);
    expect(contacts[26]).toMatchObject({
      fullName: "Nate Hine",
      email: "natehine@communityplaythings.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/nate-hine-17490326b/",
    });
    expect(alwaysShowContactIcons("communityplaythings.co.uk")).toBe(true);
  });

  it("imports all 23 Cosafe contacts and does not give Jonas Strandell someone else's LinkedIn", async () => {
    const stored = (await import("@/data/company-contacts/cosafe.com.json")).default;
    expect(stored.contacts).toHaveLength(23);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "46 840 940 020")).toBe(true);

    const contacts = getCompanyContacts("cosafe.com", {
      companyName: "Cosafe Technology AB",
      firstName: "Jonas",
      lastName: "Strandell",
      designation: "CMO",
      email: "jonas.strandell@cosafe.com",
      phone: "46 840 940 020",
      country: "Sweden",
      personLinkedInUrl: "https://www.linkedin.com/in/joakim-genetay-9430867/?originalSubdomain=se",
      companyLinkedInUrl: "https://www.linkedin.com/company/cosafe/",
    })!;
    expect(contacts).toHaveLength(23);
    expect(contacts[0]).toMatchObject({
      fullName: "Jonas Strandell",
      email: "jonas.strandell@cosafe.com",
      personLinkedInUrl: null, // directory link is /in/joakim-genetay — not his
    });
    expect(contacts.map((c) => c.fullName)).toContain("Piotr Dżaluk");
    expect(contacts.every((c) => c.mobile === "46 840 940 020")).toBe(true);
    expect(contacts.every((c) => c.company === "Cosafe Technology")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/cosafe/")).toBe(true);
    expect(alwaysShowContactIcons("cosafe.com")).toBe(true);
  });

  it("imports the 75 unique Compro contacts, realigns Ravi Ranjan, and keeps the directory contact", async () => {
    const stored = (await import("@/data/company-contacts/comprotechnologies.com.json")).default;
    expect(stored.contacts).toHaveLength(75);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "91 11 42011900")).toBe(true);

    const contacts = getCompanyContacts("comprotechnologies.com", {
      companyName: "Compro Technologies Private Limited",
      firstName: "Arun",
      lastName: "Nair",
      designation: "Senior Vice President",
      email: "arun.nair@comprotechnologies.com",
      phone: "91 11 42011900",
      country: "India",
      personLinkedInUrl: "https://www.linkedin.com/in/arun-nair-3263a749",
      companyLinkedInUrl: "https://www.linkedin.com/company/compro-technologies/",
    })!;
    expect(contacts).toHaveLength(76);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(76);
    expect(contacts[0].fullName).toBe("Sejal Mathur");
    expect(contacts[74].fullName).toBe("Yashi Jain");
    expect(contacts.find((c) => c.fullName === "Ravi Ranjan")).toMatchObject({
      jobTitle: "Senior Manager - Visual Design, Graphics & UI/UX",
      country: "India",
    });
    expect(new Set(contacts.map((c) => c.country))).toEqual(new Set(["India", "Spain", "United States"]));
    expect(contacts.every((c) => c.mobile === "91 11 42011900")).toBe(true);
    expect(contacts.slice(0, 75).every((c) => c.company === "Compro Technologies")).toBe(true);
    expect(contacts[75]).toMatchObject({
      fullName: "Arun Nair",
      email: "arun.nair@comprotechnologies.com",
      personLinkedInUrl: "https://www.linkedin.com/in/arun-nair-3263a749",
    });
    expect(alwaysShowContactIcons("comprotechnologies.com")).toBe(true);
  });

  it("imports all 68 CPOMS contacts in order with the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/cpoms.co.uk.json")).default;
    expect(stored.contacts).toHaveLength(68);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 1756 79 7766")).toBe(true);

    const contacts = getCompanyContacts("cpoms.co.uk", {
      companyName: "CPOMS Systems Limited",
      firstName: "Rachel",
      lastName: "Green",
      designation: "Marketing Communications Manager",
      email: "rachel.green@cpoms.co.uk",
      phone: "44 1756 79 7766",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/rachel-green-8264035b",
      companyLinkedInUrl: "https://www.linkedin.com/company/cpomsuk/",
    })!;
    expect(contacts).toHaveLength(68);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(68);
    expect(contacts[0].fullName).toBe("Oluwaseyi Aimudo");
    expect(contacts[67].fullName).toBe("Wiktoria Plata");
    expect(contacts.every((c) => c.mobile === "44 1756 79 7766")).toBe(true);
    expect(contacts.every((c) => c.company === "CPOMS Systems")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/cpomsuk/")).toBe(true);
    expect(contacts[3]).toMatchObject({
      fullName: "Rachel Green",
      email: "rachel.green@cpoms.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/rachel-green-8264035b",
    });
    expect(alwaysShowContactIcons("cpoms.co.uk")).toBe(true);
  });

  it("imports all 71 CRB Cunninghams rows in order with the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/crbcunninghams.co.uk.json")).default;
    expect(stored.contacts).toHaveLength(71);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 333 014 3065")).toBe(true);

    const contacts = getCompanyContacts("crbcunninghams.co.uk", {
      companyName: "CRB Cunninghams",
      firstName: "Katie",
      lastName: "Barker",
      designation: "Marketing Executive",
      email: "katie.barker@crbcunninghams.co.uk",
      phone: "44 333 014 3065",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/katie-barker-82400a257",
      companyLinkedInUrl: "https://www.linkedin.com/company/crb-cunninghams/?originalSubdomain=uk",
    })!;
    expect(contacts).toHaveLength(71);
    expect(contacts[0].fullName).toBe("Sarah Williams");
    expect(contacts[70].fullName).toBe("Brian Highley");
    expect(contacts.every((c) => c.mobile === "44 333 014 3065")).toBe(true);
    expect(contacts.every((c) => c.company === "CRB Cunninghams")).toBe(true);
    expect(
      contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/crb-cunninghams/?originalSubdomain=uk")
    ).toBe(true);
    expect(contacts.find((c) => c.fullName === "Katie Barker")).toMatchObject({
      email: "katie.barker@crbcunninghams.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/katie-barker-82400a257",
    });
    // Kept as the sheet has it (flagged to the owner): not obviously a person.
    expect(contacts.find((c) => c.fullName === "The Marketing Manager")!.jobTitle).toBe("Company Profile");
    expect(alwaysShowContactIcons("crbcunninghams.co.uk")).toBe(true);
  });

  it("imports all 42 Crick Software contacts in order with the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/cricksoft.com.json")).default;
    expect(stored.contacts).toHaveLength(42);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 1604 671691")).toBe(true);

    const contacts = getCompanyContacts("cricksoft.com", {
      companyName: "Crick Software Ltd",
      firstName: "Lina",
      lastName: "Howarth",
      designation: "Chief Executive Officer",
      email: "lina.howarth@cricksoft.com",
      phone: "44 1604 671691",
      country: "United Kingdom",
      personLinkedInUrl: "https://uk.linkedin.com/in/lina-howarth-6922ba183",
      companyLinkedInUrl: "https://www.linkedin.com/company/crick-software-ltd/",
    })!;
    expect(contacts).toHaveLength(42);
    expect(contacts[0].fullName).toBe("Kyle Odierno");
    expect(contacts[41].fullName).toBe("Deborah Livingstone");
    expect(contacts.every((c) => c.mobile === "44 1604 671691")).toBe(true);
    expect(contacts.every((c) => c.company === "Crick Software")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/crick-software-ltd/")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Lina Howarth")).toMatchObject({
      email: "lina.howarth@cricksoft.com",
      personLinkedInUrl: "https://uk.linkedin.com/in/lina-howarth-6922ba183",
    });
    expect(contacts.filter((c) => c.fullName === "John Crick").map((c) => c.jobTitle)).toEqual([
      "CEO",
      "Founder & Chairman",
    ]);
    expect(contacts.map((c) => c.fullName)).toContain("Siân Rice");
    expect(alwaysShowContactIcons("cricksoft.com")).toBe(true);
  });

  it("imports all 6 Data Harvest rows in order with the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/data-harvest.co.uk.json")).default;
    expect(stored.contacts).toHaveLength(6);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 1525 373666")).toBe(true);

    const contacts = getCompanyContacts("data-harvest.co.uk", {
      companyName: "Data Harvest",
      firstName: "Lee",
      lastName: "Grahame",
      designation: "Managing Director",
      email: "lee.grahame@data-harvest.co.uk",
      phone: "44 1525 373666",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/leegrahame/",
      companyLinkedInUrl: "https://www.linkedin.com/company/data-harvest-group-ltd/",
    })!;
    expect(contacts.map((c) => c.fullName.split(" ").slice(0, 2).join(" "))).toEqual([
      "Nick Brown",
      "Lee Grahame",
      "Ben Collins",
      "Connie Lwichi",
      "Neil Morgan",
      "Yes Yes",
    ]);
    expect(contacts.every((c) => c.mobile === "44 1525 373666")).toBe(true);
    expect(contacts.every((c) => c.company === "Data Harvest Group")).toBe(true);
    expect(contacts[1]).toMatchObject({
      email: "lee.grahame@data-harvest.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/leegrahame/",
    });
    expect(alwaysShowContactIcons("data-harvest.co.uk")).toBe(true);
  });

  it("imports all 4 Deesha rows with no shared mobile, folding in the directory contact", () => {
    const contacts = getCompanyContacts("deesha.ai", {
      companyName: "Deesha",
      firstName: "Amy",
      lastName: "Martin Amima",
      designation: "Product and Education Data Lead",
      email: "amy.martin@deesha.ai",
      phone: null,
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/amy-martin-71466aa6/",
      companyLinkedInUrl: "https://www.linkedin.com/company/deesha-ai/",
    })!;
    expect(contacts.map((c) => `${c.fullName} | ${c.jobTitle}`)).toEqual([
      "Nidhi Sharma | Advisor",
      "Amy Martin Amima | Product and Education Data Lead",
      "Kb Thapa | Digital Marketing Intern",
      "Nidhi Sharma | Advisor, consultant",
    ]);
    expect(contacts.every((c) => c.mobile === null)).toBe(true);
    expect(contacts.every((c) => c.company === "Deesha")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/deesha-ai/")).toBe(true);
    expect(contacts[1]).toMatchObject({
      email: "amy.martin@deesha.ai",
      personLinkedInUrl: "https://www.linkedin.com/in/amy-martin-71466aa6/",
    });
    expect(alwaysShowContactIcons("deesha.ai")).toBe(true);
  });

  it("imports all 3 Dily contacts, treating 'Not Available' as empty", () => {
    const contacts = getCompanyContacts("dilyclass.com", {
      companyName: "Dily",
      firstName: "Atakan",
      lastName: "Uyduran",
      designation: "Co-Founder & CEO",
      email: "atakan@dilyclass.com",
      phone: null,
      country: "Türkiye",
      personLinkedInUrl: "https://www.linkedin.com/in/atakan-uyduran/",
      companyLinkedInUrl: "https://www.linkedin.com/company/dilyclass",
    })!;
    expect(contacts.map((c) => `${c.fullName} | ${c.jobTitle}`)).toEqual([
      "Atakan Uyduran | Co-Founder & CEO",
      "Eda Çakır | Business Development Intern",
      "Kerem Akşahin | Proje Yönetimi Stajyeri",
    ]);
    expect(contacts[0]).toMatchObject({
      email: "atakan@dilyclass.com",
      personLinkedInUrl: "https://www.linkedin.com/in/atakan-uyduran/",
    });
    expect(contacts.slice(1).every((c) => c.email === null && c.mobile === null)).toBe(true);
    expect(contacts.every((c) => c.mobile === null && c.company === "Dily")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/dilyclass")).toBe(true);
    expect(alwaysShowContactIcons("dilyclass.com")).toBe(true);
  });

  it("imports all 12 Docex 360 contacts in order with the stored mobile", async () => {
    const stored = (await import("@/data/company-contacts/docex360.co.uk.json")).default;
    expect(stored.contacts).toHaveLength(12);
    expect(stored.contacts.every((c: { mobile: string | null }) => c.mobile === "44 1403 338608")).toBe(true);

    const contacts = getCompanyContacts("docex360.co.uk", {
      companyName: "Docex 360",
      firstName: "Ben",
      lastName: "Coughlan",
      designation: "Director - Owner",
      email: "ben.coughlan@docex360.co.uk",
      phone: "44 1403 338608",
      country: "United Kingdom",
      personLinkedInUrl: "https://www.linkedin.com/in/ben-coughlan-3a355217",
      companyLinkedInUrl: "https://www.linkedin.com/company/docex360/",
    })!;
    expect(contacts).toHaveLength(12);
    expect(contacts[0].fullName).toBe("Kiri Hewitt");
    expect(contacts[11].fullName).toBe("Jack Nye");
    expect(contacts.every((c) => c.mobile === "44 1403 338608")).toBe(true);
    expect(contacts.every((c) => c.company === "Docex360")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/docex360/")).toBe(true);
    expect(contacts[2]).toMatchObject({
      fullName: "Ben Coughlan",
      email: "ben.coughlan@docex360.co.uk",
      personLinkedInUrl: "https://www.linkedin.com/in/ben-coughlan-3a355217",
    });
    // Ben Hall shares a first name but is not the directory's Ben Coughlan.
    expect(contacts[1].email).toBeNull();
    expect(alwaysShowContactIcons("docex360.co.uk")).toBe(true);
  });

  it("imports all 84 Edpuzzle contacts in order with the owner's shared mobile", () => {
    const contacts = getCompanyContacts("edpuzzle.com", {
      companyName: "Edpuzzle",
      firstName: "Sage",
      lastName: "Streicher",
      designation: "Marketing Coordinator",
      email: "sage@edpuzzle.com",
      phone: "1 650 336 4934",
      country: "United States",
      personLinkedInUrl: "https://www.linkedin.com/in/sagestreicher/",
      companyLinkedInUrl: "https://www.linkedin.com/company/edpuzzle-inc-/",
    })!;
    expect(contacts).toHaveLength(84);
    expect(new Set(contacts.map((c) => c.fullName)).size).toBe(84);
    expect(contacts[0].fullName).toBe("Albert Hernández Pellicer");
    expect(contacts[83].fullName).toBe("Sneha Tharayil");
    expect(contacts.every((c) => c.company === "Edpuzzle")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/edpuzzle-inc-/")).toBe(true);
    // 2026-11-22: owner's number on every Edpuzzle row.
    expect(contacts.every((c) => c.mobile === "1 650 336 4934")).toBe(true);
    expect(contacts.find((c) => c.fullName === "Sage Streicher")).toMatchObject({
      email: "sage@edpuzzle.com",
      personLinkedInUrl: "https://www.linkedin.com/in/sagestreicher/",
    });
    expect(alwaysShowContactIcons("edpuzzle.com")).toBe(true);
  });

  it("imports all 3 EDUSOFX contacts with no shared mobile, folding in the directory contact", () => {
    const contacts = getCompanyContacts("edusofx.com", {
      companyName: "EDUSOFX",
      firstName: "Hatem",
      lastName: "Sallam",
      designation: "Co-Founder and CEO",
      email: "hatem@edusofx.com",
      phone: null,
      country: "United Arab Emirates",
      personLinkedInUrl: "https://www.linkedin.com/in/hsallam",
      companyLinkedInUrl: "https://www.linkedin.com/company/edusofx/",
    })!;
    expect(contacts.map((c) => `${c.fullName} | ${c.country}`)).toEqual([
      "Hatem Sallam | United Arab Emirates",
      "Ahmed Tolba | Egypt",
      "Islam Shaalan | Canada",
    ]);
    expect(contacts[0]).toMatchObject({ email: "hatem@edusofx.com", personLinkedInUrl: "https://www.linkedin.com/in/hsallam" });
    expect(contacts.every((c) => c.mobile === null && c.company === "EduSofx")).toBe(true);
    expect(contacts.every((c) => c.companyLinkedInUrl === "https://www.linkedin.com/company/edusofx/")).toBe(true);
    expect(alwaysShowContactIcons("edusofx.com")).toBe(true);
  });

  describe("2026-11-22 batch of 18 companies", () => {
    const batch: Array<{
      domain: string;
      count: number;
      first: string;
      company: string | null;
      mobile: string | null; // null = preserve (files carry none)
    }> = [
      { domain: "eduflix.com", count: 2, first: "Lina Lindqvist", company: "Eduflix", mobile: null },
      { domain: "edutech.global", count: 19, first: "Oriyomi Ogunro", company: "EduTech Global", mobile: null },
      { domain: "epson.co.uk", count: 99, first: "Phil Mcmullin", company: "Epson UK & I", mobile: null },
      { domain: "eset.com", count: 50, first: "Alexander Stoyanov", company: "Eset Uk", mobile: "44 1202 405 405" },
      { domain: "everybodycounts.org.uk", count: 1, first: "Christian Fuller", company: "Everybody Counts Limited", mobile: null },
      { domain: "fortinet.com", count: 99, first: "Allan Lau", company: "Fortinet", mobile: "+1-866-868-3678" },
      { domain: "geckoengage.com", count: 37, first: "Jonny Richardson", company: "Gecko | AI-Powered Student Engagement Platform", mobile: "44 131 541 2296" },
      { domain: "globisens.net", count: 4, first: "Steven Morrison", company: "Globalsense", mobile: null },
      { domain: "etapa.com.br", count: 100, first: "Simone De Farias", company: "ETAPA Educacional", mobile: null },
      { domain: "hp.com", count: 4, first: "Jason Hewins", company: "Hp Inc Uk Limited", mobile: "1 650 857 1501" },
      { domain: "hyetteducation.com", count: 11, first: "Antony Hyett", company: "Hyett Education", mobile: "44 7715579033" },
      { domain: "i-screammedia.com", count: 36, first: "Chris Kihwan Lee", company: "i-Scream Media", mobile: "+82-2-3440-2300" },
      { domain: "ict-direct.co.uk", count: 5, first: "Dave Foulks", company: "ICT Direct - Refurbished Computer Hardware", mobile: "44 1254 820 980" },
      { domain: "indivi.tech", count: 13, first: "Ece Bilgenur Demir", company: "indivitech", mobile: "90 539 843 77 54" },
      { domain: "indota.com", count: 2, first: "Yeria Cerón Mendoza", company: "Indota", mobile: "31 592 201 351" },
      { domain: "infento.com", count: 10, first: "Sander Letema", company: null, mobile: "31 20 261 64 50" },
      { domain: "intel.com", count: 1, first: "Priya Iyer", company: "Intel Corporation-US", mobile: null },
      { domain: "interactive365.co.uk", count: 3, first: "George Spree", company: "Interactive365", mobile: "44 20 3621 4714" },
    ];

    it.each(batch)("$domain: $count stored contacts in sheet order, own mobile rule, icons on", async (entry) => {
      const stored = (await import(`@/data/company-contacts/${entry.domain}.json`)).default as {
        contacts: Array<{ fullName: string; company: string | null; mobile: string | null }>;
      };
      expect(stored.contacts).toHaveLength(entry.count);
      expect(stored.contacts[0].fullName).toBe(entry.first);
      if (entry.company) expect(stored.contacts.every((c) => c.company === entry.company)).toBe(true);
      if (entry.mobile) {
        expect(stored.contacts.every((c) => c.mobile === entry.mobile)).toBe(true);
        expect(getCompanyContacts(entry.domain)!.every((c) => c.mobile === entry.mobile)).toBe(true);
      } else {
        expect(stored.contacts.every((c) => c.mobile === null)).toBe(true);
      }
      expect(alwaysShowContactIcons(entry.domain)).toBe(true);
    });

    it("never carries one company's mobile number into another company", () => {
      const numbers = batch.filter((b) => b.mobile).map((b) => [b.domain, b.mobile] as const);
      for (const { domain } of batch) {
        const contacts = getCompanyContacts(domain)!;
        for (const [owner, number] of numbers) {
          if (owner !== domain) expect(contacts.some((c) => c.mobile === number)).toBe(false);
        }
      }
    });

    it("keeps Intel's Priya Iyer out of Interactive365 and the Epson/Fortinet blank-name rows out", () => {
      expect(getCompanyContacts("interactive365.co.uk")!.map((c) => c.fullName)).toEqual([
        "George Spree",
        "Deniss Dmitrijev",
        "Alexandra Chichko",
      ]);
      for (const domain of ["epson.co.uk", "fortinet.com"]) {
        expect(getCompanyContacts(domain)!.every((c) => c.fullName.trim().length > 0)).toBe(true);
      }
    });

    it("realigns EduTech Global's shifted row and keeps one Jenni Bristow at Hyett", () => {
      expect(getCompanyContacts("edutech.global")!.find((c) => c.fullName === "Nimat Asunogie")).toMatchObject({
        jobTitle: "Head, Branding, Marketing & Communications",
        email: null,
        mobile: null,
        country: "Nigeria",
      });
      expect(getCompanyContacts("hyetteducation.com")!.filter((c) => c.fullName === "Jenni Bristow")).toHaveLength(1);
    });
  });

  describe("2026-11-23 batch of 26 companies", () => {
    const batch: Array<{ domain: string; count: number; first: string; company: string; mobile: string | null }> = [
      { domain: "iris.co.uk", count: 15, first: "Bradley Allen", company: "IRIS Education", mobile: "44 344 815 5555" },
      { domain: "ixl.com", count: 100, first: "Ainsley Cunningham", company: "IXL Learning", mobile: "1 855 255-8800" },
      { domain: "jamf.com", count: 100, first: "Kyle Burns", company: "Jamf", mobile: "44 20 4572 655" },
      { domain: "jpik.com", count: 31, first: "Bruno Nunes", company: "jp.ik", mobile: "351 229 993 900" },
      { domain: "kahoot.com", count: 100, first: "Leanne Abrahamsson", company: "Kahoot!", mobile: null },
      { domain: "kamiapp.com", count: 100, first: "Randi Ahrndt", company: "Kami", mobile: null },
      { domain: "kidscover.eu", count: 1, first: "Albert Picardal", company: "KidsCover", mobile: "31 70 820 1040" },
      { domain: "lapsafe.com", count: 27, first: "Daisy Linihan", company: "LapSafe", mobile: "44 1787 226 16" },
      { domain: "lightspeedsystems.com", count: 100, first: "Mandy Gorena", company: "Lightspeed Systems", mobile: "44 20 4534 5200" },
      { domain: "littlegreenbutton.com", count: 9, first: "Joe Frary", company: "Little Green Button", mobile: "44 1263 888365" },
      { domain: "locker.co.uk", count: 2, first: "Doug Leach", company: "Locker Technology Limited", mobile: "44 844 549 9500" },
      { domain: "lockncharge.com", count: 33, first: "Scott Markham", company: "LocknCharge", mobile: "44 208 441 4107" },
      { domain: "logibros.com", count: 9, first: "Sangmin Albert No", company: "LOGIBROTHERS", mobile: null },
      { domain: "loudwater.io", count: 3, first: "Lance Karpelowsky", company: "Loudwater Trade and Finance Limited", mobile: null },
      { domain: "lynxnetworks.co.uk", count: 24, first: "Phil Doherty", company: "Lynx Networks ltd", mobile: "44 1908 633833" },
      { domain: "why.lyreco.com", count: 100, first: "Olivier Tassan", company: "Lyreco France", mobile: "44 8000 85 85 85" },
      { domain: "madlen.io", count: 10, first: "Ece Yalçın", company: "Madlen", mobile: "90 545 542 0511" },
      { domain: "markus.tech", count: 2, first: "Oliver Hill", company: "Markus", mobile: null },
      { domain: "mooka.ie", count: 3, first: "Suzanne Gannon", company: "Mooka Media", mobile: "353 74 970 6715" },
      { domain: "mozaweb.com", count: 76, first: "Ildikó Török", company: "Mozaik Education", mobile: null },
      { domain: "mpsuk.net", count: 17, first: "Leo Devenish", company: "MPS UK Group", mobile: "44 800 999 6066" },
      { domain: "mrswordsmith.com", count: 37, first: "Shirleigh Humphreys", company: "Mrs Wordsmith", mobile: "44 303 123 1113" },
      { domain: "net-ctrl.co.uk", count: 2, first: "George Bugg", company: "Net-Ctrl", mobile: "44 1473 281 211" },
      { domain: "netsupportsoftware.com", count: 50, first: "Tom Cairns", company: "NetSupport", mobile: "44 1778 382270" },
      { domain: "netsweeper.com", count: 46, first: "John A Robb", company: "Netsweeper", mobile: "1 519-772-0889" },
      { domain: "nutkase", count: 12, first: "Ross H. Page", company: "NutKase Accessories", mobile: null },
    ];

    it.each(batch)("$domain: $count stored contacts in sheet order, own company only, own mobile rule", async (entry) => {
      const stored = (await import(`@/data/company-contacts/${entry.domain}.json`)).default as {
        contacts: Array<{ fullName: string; company: string | null; mobile: string | null }>;
      };
      expect(stored.contacts).toHaveLength(entry.count);
      expect(stored.contacts[0].fullName).toBe(entry.first);
      expect(stored.contacts.every((c) => c.company === entry.company)).toBe(true);
      if (entry.mobile) {
        expect(stored.contacts.every((c) => c.mobile === entry.mobile)).toBe(true);
        expect(getCompanyContacts(entry.domain)!.every((c) => c.mobile === entry.mobile)).toBe(true);
      } else {
        expect(stored.contacts.every((c) => c.mobile === null)).toBe(true);
      }
      expect(alwaysShowContactIcons(entry.domain)).toBe(true);
    });

    it("never carries one company's mobile number into another company", () => {
      const numbers = batch.filter((b) => b.mobile).map((b) => [b.domain, b.mobile] as const);
      for (const { domain } of batch) {
        const contacts = getCompanyContacts(domain)!;
        for (const [owner, number] of numbers) {
          if (owner !== domain) expect(contacts.some((c) => c.mobile === number)).toBe(false);
        }
      }
    });

    it("finds NutKase by name (no website on its BETT record)", () => {
      const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
      expect(getCompanyContacts(null, { companyName: "NutKase", ...empty })!).toHaveLength(12);
      expect(alwaysShowContactIcons(null, "NutKase")).toBe(true);
    });

    it("keeps combined files apart and realigns MPS's shifted row", () => {
      const sweeper = getCompanyContacts("netsweeper.com")!.map((c) => c.fullName);
      const support = getCompanyContacts("netsupportsoftware.com")!.map((c) => c.fullName);
      const nut = getCompanyContacts(null, {
        companyName: "NutKase", firstName: null, lastName: null, designation: null, email: null, phone: null,
        country: null, personLinkedInUrl: null, companyLinkedInUrl: null,
      })!.map((c) => c.fullName);
      expect(sweeper.filter((n) => support.includes(n))).toEqual([]);
      expect(nut.filter((n) => sweeper.includes(n) || support.includes(n))).toEqual([]);
      expect(getCompanyContacts("mpsuk.net")!.find((c) => c.fullName === "Tom Critchley")).toMatchObject({
        jobTitle: "Purchasing, Procurement & IT",
        email: null,
        country: "United Kingdom",
      });
    });

    it("merges LogiBrothers' directory contact (SangMin Albert) into the sheet's Sangmin Albert No", () => {
      const contacts = getCompanyContacts("logibros.com", {
        companyName: "LogiBrothers", firstName: "SangMin", lastName: "Albert", designation: "Founder & CEO",
        email: "albert@logibros.com", phone: null, country: "South Korea",
        personLinkedInUrl: "https://kr.linkedin.com/in/sangmin-albert-no",
        companyLinkedInUrl: "https://www.linkedin.com/company/logibrothers/",
      })!;
      expect(contacts).toHaveLength(9);
      expect(contacts[0]).toMatchObject({ fullName: "Sangmin Albert No", email: "albert@logibros.com" });
    });
  });

  describe("2026-11-23 six companies from All_6_Companies_Contacts.csv", () => {
    const six = [
      { domain: "okulyo.com", count: 7, first: "Emre Cekic", company: "Okulyo", mobile: "+90 850 307 7242" },
      { domain: "tp-link.com", count: 99, first: "Alessandro Casiraghi", company: "Omada by TP-Link Italia", mobile: "+44 345 147 0017" },
      { domain: "openlms.net", count: 99, first: "James Smith", company: "Open LMS", mobile: null },
      { domain: "padlet.com", count: 67, first: "Bryan Chong", company: "Padlet", mobile: null },
      { domain: "paperly.education", count: 16, first: "Natalie Nguyen", company: "Paperly", mobile: "+61 1300 472 737" },
      { domain: "parentpay.com", count: 100, first: "Jay Payne", company: "ParentPay Group", mobile: null },
    ];

    it.each(six)("$domain: $count contacts of $company only, in CSV order, own mobile rule", async (entry) => {
      const stored = (await import(`@/data/company-contacts/${entry.domain}.json`)).default as {
        contacts: Array<{ fullName: string; company: string | null; mobile: string | null }>;
      };
      expect(stored.contacts).toHaveLength(entry.count);
      expect(stored.contacts[0].fullName).toBe(entry.first);
      expect(stored.contacts.every((c) => c.company === entry.company)).toBe(true);
      // No row repeated exactly (Open LMS has two names with two different titles each — kept).
      expect(new Set(stored.contacts.map((c) => JSON.stringify(c))).size).toBe(entry.count);
      if (entry.mobile) {
        expect(getCompanyContacts(entry.domain)!.every((c) => c.mobile === entry.mobile)).toBe(true);
      } else {
        expect(stored.contacts.every((c) => c.mobile === null)).toBe(true);
      }
      expect(alwaysShowContactIcons(entry.domain)).toBe(true);
    });

    it("accounts for every one of the CSV's 406 rows", () => {
      // 388 imported + 18 exact repeat rows skipped (Paperly 16, Omada 1, Open LMS 1) = 406.
      const imported = six.reduce((n, s) => n + getCompanyContacts(s.domain)!.length, 0);
      expect(imported).toBe(388);
      expect(imported + 16 + 1 + 1).toBe(406);
    });

    it("never carries one company's number into another", () => {
      const numbers = six.filter((s) => s.mobile).map((s) => [s.domain, s.mobile] as const);
      for (const { domain } of six) {
        const contacts = getCompanyContacts(domain)!;
        for (const [owner, number] of numbers) {
          if (owner !== domain) expect(contacts.some((c) => c.mobile === number)).toBe(false);
        }
      }
    });
  });

  describe("2026-11-23 companies from all8companies.csv", () => {
    const five = [
      { domain: "pearltrees.com", count: 50, first: "Patrice Lamothe", company: "Pearltrees", mobile: "+33 143 489 462" },
      { domain: "phlow.academy", count: 1, first: "Paul Dunne", company: "Phlow Academy", mobile: null },
      { domain: "phonelocker.com", count: 4, first: "Frankie Wilson", company: "Phone Locker®", mobile: "+44 203 161 8121" },
      { domain: "redboxvr.com", count: 6, first: "James Hill", company: "RedboxVR", mobile: "+44 1253 804802" },
      { domain: "revoducate.matrixlms.com", count: 1, first: "Moshe Facler", company: "REVODUCATE", mobile: null },
    ];

    it.each(five)("$domain: $count contacts of $company only, own mobile rule", async (entry) => {
      const stored = (await import(`@/data/company-contacts/${entry.domain}.json`)).default as {
        contacts: Array<{ fullName: string; company: string | null; mobile: string | null }>;
      };
      expect(stored.contacts).toHaveLength(entry.count);
      expect(stored.contacts[0].fullName).toBe(entry.first);
      expect(stored.contacts.every((c) => c.company === entry.company)).toBe(true);
      if (entry.mobile) expect(getCompanyContacts(entry.domain)!.every((c) => c.mobile === entry.mobile)).toBe(true);
      else expect(stored.contacts.every((c) => c.mobile === null)).toBe(true);
      expect(alwaysShowContactIcons(entry.domain)).toBe(true);
    });

    it("finds Phlow Academy and REVODUCATE from their BETT websites (path / subdomain)", () => {
      const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
      // BETT website https://www.phlow.academy/contact → domain phlow.academy
      expect(getCompanyContacts("phlow.academy", { companyName: "Phlow Academy", ...empty })!).toHaveLength(1);
      // REVODUCATE's directory contact (Moshe FACLER) is the sheet's Moshe Facler — merged, not added.
      const rev = getCompanyContacts("revoducate.matrixlms.com", {
        ...empty, companyName: "REVODUCATE", firstName: "Moshe", lastName: "FACLER", designation: "Founder & CEO",
        email: "moshe@revoducate.com", personLinkedInUrl: "https://www.linkedin.com/in/dr-moshe-facler-ph-d-7644172bb/",
        companyLinkedInUrl: "https://www.linkedin.com/company/revoducate",
      })!;
      expect(rev).toHaveLength(1);
      expect(rev[0]).toMatchObject({ email: "moshe@revoducate.com", mobile: null });
    });

    it("does not attach 'Prowise Solutions Inc' (IT staffing) to the Prowise exhibitor", () => {
      expect(getCompanyContacts("prowise.com")).toBeNull();
    });
  });

  describe("2026-11-24 companies from company_contacts.xlsx", () => {
    const seven = [
      { domain: "pasco.com", count: 99, first: "Kate Hay", company: "PASCO scientific", mobile: "1 800-772-8700" },
      { domain: "pwdsupplies.co.uk", count: 23, first: "Neil Lavender", company: "PWD Supplies", mobile: "44 800 999 5683" },
      { domain: "robopack.com", count: 11, first: "Clint Williams", company: "Robopack", mobile: "45 70 22 11 55" },
      { domain: "schoolai.com", count: 100, first: "Katherine Picarde", company: "SchoolAI", mobile: "1 801-396-0051" },
      { domain: "schoolbusnet.eu", count: 10, first: "Panagiotis Vasileiou", company: "SchoolBusNet", mobile: "30 2109622633" },
      { domain: "schoolsbroadband.co.uk", count: 2, first: "Jo Jerome", company: "Schools Broadband", mobile: "44 1133 222 333" },
      { domain: "screenbeam.com", count: 45, first: "Kenneth Crosley", company: "ScreenBeam", mobile: "1 800 752 7820" },
    ];

    it.each(seven)("$domain: $count contacts of $company, own mobile", async (entry) => {
      const stored = (await import(`@/data/company-contacts/${entry.domain}.json`)).default as {
        contacts: Array<{ fullName: string; company: string | null; mobile: string | null }>;
      };
      expect(stored.contacts).toHaveLength(entry.count);
      expect(stored.contacts[0].fullName).toBe(entry.first);
      expect(stored.contacts.every((c) => c.company === entry.company)).toBe(true);
      expect(getCompanyContacts(entry.domain)!.every((c) => c.mobile === entry.mobile)).toBe(true);
      expect(alwaysShowContactIcons(entry.domain)).toBe(true);
    });

    it("keeps PWD Supplies to its UK staff, without the Public Works Department rows", () => {
      const pwd = getCompanyContacts("pwdsupplies.co.uk")!;
      expect(pwd.every((c) => c.country === "United Kingdom")).toBe(true);
      expect(pwd.some((c) => /pwd|government|peon/i.test(c.jobTitle ?? ""))).toBe(false);
    });

    it("opens a mailto from the paper-plane where an email exists (directory contact)", () => {
      const contacts = getCompanyContacts("pwdsupplies.co.uk", {
        companyName: "PWD Supplies", firstName: "Pete", lastName: "Forbes", designation: "Marketing Manager",
        email: "peteforbes@pwdsupplies.co.uk", phone: "44 800 999 5683", country: "United Kingdom",
        personLinkedInUrl: "https://www.linkedin.com/in/pete-forbes-b732bb184",
        companyLinkedInUrl: "https://www.linkedin.com/company/pwd-supplies/",
      })!;
      expect(contacts).toHaveLength(23);
      expect(contacts.find((c) => c.fullName === "Pete Forbes")).toMatchObject({
        email: "peteforbes@pwdsupplies.co.uk",
        messagingUrl: "mailto:peteforbes@pwdsupplies.co.uk",
      });
      // No email → no invented destination.
      expect(contacts.filter((c) => c.fullName !== "Pete Forbes").every((c) => !c.messagingUrl)).toBe(true);
    });

    it("does not attach the retail 'Purple' rows to the Purple (WiFi) exhibitor", () => {
      const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
      expect(getCompanyContacts(null, { companyName: "Purple", ...empty })).toBeNull();
    });
  });

  describe("2026-11-24 companies from new_contacts_only.xlsx", () => {
    const ten = [
      { domain: "securly.com", count: 100, first: "Jenni Handley", company: "Securly", mobile: "44 808 164 9773" },
      { domain: "seesaw.com", count: 100, company: "Seesaw Learning", mobile: "1 855 673 3729" },
      { domain: "sendient.ai", count: 19, company: "Sendient", mobile: "44 1926 811777" },
      { domain: "signinapp.com", count: 43, company: "Sign In App | Visitor Management and Employee Sign In", mobile: "44 333 016 3551" },
      { domain: "simplyhealth", count: 100, company: "Simplyhealth", mobile: null },
      { domain: "skolaris.net", count: 5, company: "Skolaris", mobile: "420 777 267 735" },
      { domain: "skolon.com", count: 4, company: "Skolon UK", mobile: null },
      { domain: "surpass.com", count: 96, company: "Surpass Assessment", mobile: "44 1274 203 250" },
      { domain: "switch4schools.com.au", count: 6, company: "Switch4Schools", mobile: "61 7 3186 9417" },
      { domain: "switchshop.co.uk", count: 68, company: "Switchshop Limited", mobile: "44 1438 831870" },
    ];

    it.each(ten)("$domain: $count contacts, own company only, own mobile rule, icons + mailto on", async (entry) => {
      const stored = (await import(`@/data/company-contacts/${entry.domain}.json`)).default as {
        contacts: Array<{ fullName: string; company: string | null; mobile: string | null }>;
      };
      expect(stored.contacts).toHaveLength(entry.count);
      const blankAllowed = entry.domain === "securly.com" ? 1 : 0;
      expect(stored.contacts.filter((c) => c.company !== entry.company)).toHaveLength(blankAllowed);
      if (entry.mobile) expect(getCompanyContacts(entry.domain)!.every((c) => c.mobile === entry.mobile)).toBe(true);
      else expect(stored.contacts.every((c) => c.mobile === null)).toBe(true);
      expect(alwaysShowContactIcons(entry.domain)).toBe(true);
    });

    it("accounts for all 541 rows and puts Portia Hines (Company '-') under Securly only", () => {
      expect(ten.reduce((n, t) => n + t.count, 0)).toBe(541);
      const holders = ten.filter((t) => getCompanyContacts(t.domain)!.some((c) => c.fullName === "Portia Hines"));
      expect(holders.map((t) => t.domain)).toEqual(["securly.com"]);
    });

    it("finds Simplyhealth by exact name and wires mailto for directory emails", () => {
      const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
      expect(getCompanyContacts(null, { companyName: "Simplyhealth", ...empty })!).toHaveLength(100);
      const securly = getCompanyContacts("securly.com", {
        companyName: "Securly", firstName: "Ronnie", lastName: "Fraser", designation: "Sales Director, EMEA",
        email: "ronnie@securly.com", phone: "44 808 164 9773", country: "United Kingdom",
        personLinkedInUrl: "https://uk.linkedin.com/in/ronniefraser", companyLinkedInUrl: "https://www.linkedin.com/company/securly/",
      })!;
      expect(securly.find((c) => c.fullName === "Ronnie Fraser")).toMatchObject({
        email: "ronnie@securly.com",
        messagingUrl: "mailto:ronnie@securly.com",
        personLinkedInUrl: "https://uk.linkedin.com/in/ronniefraser",
      });
    });
  });

  describe("2026-11-24 five-company workbook (Teachers Talk Radio … TOP Marks)", () => {
    const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };

    it("imports Teachers Talk Radio (by name), TET (UK only), The Education Space and Toddle with the right mobiles", () => {
      const ttr = getCompanyContacts(null, { companyName: "Teachers Talk Radio", ...empty })!;
      expect(ttr).toHaveLength(6);
      expect(ttr.every((c) => c.mobile === null && c.company === "Teachers Talk Radio")).toBe(true);

      const tet = getCompanyContacts("tet.co.uk")!;
      expect(tet).toHaveLength(43);
      expect(tet[0].fullName).toBe("William Brooke");
      expect(tet.every((c) => c.country === "United Kingdom" && c.mobile === "44 20 7553 9950")).toBe(true);
      expect(tet.some((c) => /spammer|dfgn/i.test(c.jobTitle ?? ""))).toBe(false);

      const space = getCompanyContacts("theeducationspace.co.uk")!;
      expect(space).toHaveLength(31);
      expect(space.every((c) => c.mobile === "44 20 8249 6900" && c.company === "The Education Space")).toBe(true);

      const toddle = getCompanyContacts("toddleapp.com")!;
      expect(toddle).toHaveLength(1);
      expect(toddle[0]).toMatchObject({ company: "Toddle Learning Solutions", mobile: null });

      for (const d of ["tet.co.uk", "theeducationspace.co.uk", "toddleapp.com"]) expect(alwaysShowContactIcons(d)).toBe(true);
      expect(alwaysShowContactIcons(null, "Teachers Talk Radio")).toBe(true);
    });

    it("does not attach the unrelated 'TOP Marks' rows to either Top Marks exhibitor", () => {
      expect(getCompanyContacts("topmarks.ai")).toBeNull();
      expect(getCompanyContacts(null, { companyName: "Top Marks", ...empty })).toBeNull();
    });

    it("wires the paper-plane to email for a directory contact (TET's Eralp Iyikan, appended)", () => {
      const tet = getCompanyContacts("tet.co.uk", {
        ...empty, companyName: "TET Limited", firstName: "Eralp", lastName: "Iyikan", designation: "Director",
        email: "eralp@tet.co.uk", phone: "44 20 7553 9950", country: "United Kingdom",
        personLinkedInUrl: "https://www.linkedin.com/in/eralp-iyikan-03031312/",
        companyLinkedInUrl: "https://www.linkedin.com/company/tetlimited/",
      })!;
      expect(tet).toHaveLength(44);
      expect(tet[43]).toMatchObject({ fullName: "Eralp Iyikan", messagingUrl: "mailto:eralp@tet.co.uk", mobile: "44 20 7553 9950" });
    });
  });

  describe("2026-11-25 companies from Company_People_Contacts.xlsx", () => {
    const ten = [
      { domain: "sketchup.trimble.com", count: 100, company: "Trimble", mobile: null },
      { domain: "truscholar.io", count: 49, company: "TruScholar", mobile: "91 84848 13210" },
      { domain: "tts-group.co.uk", count: 91, company: "TTS Resources", mobile: "44 800 138 1370" },
      { domain: "ui.com", count: 100, company: "Ubiquiti", mobile: null },
      { domain: "vapeguardian.com", count: 5, company: "Vape Guardian", mobile: "44 330 133 0758" },
      { domain: "venturedsolutions.com", count: 100, company: "VenturEd Solutions", mobile: "44 20 7237 8456" },
      { domain: "verkada.com", count: 100, company: "Verkada", mobile: "1 650 514-2500" },
      { domain: "very-pc.co.uk", count: 28, company: "VeryPC", mobile: "44 114 321 8609" },
      { domain: "wiris.com", count: 73, company: "WIRIS", mobile: "34 932 804 805" },
    ];

    it.each(ten)("$domain: $count contacts of $company, own mobile rule, icons + mailto", async (entry) => {
      const stored = (await import(`@/data/company-contacts/${entry.domain}.json`)).default as {
        contacts: Array<{ fullName: string; company: string | null; mobile: string | null }>;
      };
      expect(stored.contacts).toHaveLength(entry.count);
      expect(stored.contacts.every((c) => c.company === entry.company)).toBe(true);
      if (entry.mobile) expect(getCompanyContacts(entry.domain)!.every((c) => c.mobile === entry.mobile)).toBe(true);
      else expect(stored.contacts.every((c) => c.mobile === null)).toBe(true);
      expect(alwaysShowContactIcons(entry.domain)).toBe(true);
    });

    it("imports TOPIQ by exact name without Trimble's phone number", () => {
      const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
      const topiq = getCompanyContacts(null, { companyName: "TopIQ", ...empty })!;
      expect(topiq).toHaveLength(6);
      expect(topiq.every((c) => c.mobile === null && c.company === "TOPIQ")).toBe(true);
      // +1-800-874-6253 is Trimble's BETT phone; it must not appear on any company here.
      for (const d of ["topiq", ...ten.map((t) => t.domain)]) {
        const list = d === "topiq" ? topiq : getCompanyContacts(d)!;
        expect(list.some((c) => c.mobile === "+1-800-874-6253")).toBe(false);
      }
    });

    it("pruned TTS and WIRIS of unrelated overseas rows", () => {
      const tts = getCompanyContacts("tts-group.co.uk")!;
      expect(tts.some((c) => /ambulancias|trucks drivers|security officer|data entry|kanvaser/i.test(c.jobTitle ?? ""))).toBe(false);
      expect(tts.find((c) => c.country === "United Arab Emirates")!.jobTitle).toMatch(/International Sales/);
      const wiris = getCompanyContacts("wiris.com")!;
      expect(wiris.some((c) => ["Viet Nam", "India"].includes(c.country ?? ""))).toBe(false);
    });
  });

  describe("2026-11-25 ZAGG and Zioxi", () => {
    it("imports 100 ZAGG and 25 Zioxi contacts, each with only its own number", () => {
      const zagg = getCompanyContacts("zagg.com")!;
      const zioxi = getCompanyContacts("zioxi.com")!;
      expect(zagg).toHaveLength(100);
      expect(zioxi).toHaveLength(25);
      expect(zagg.every((c) => c.company === "ZAGG" && c.mobile === "+1-800-700-9244")).toBe(true);
      expect(zioxi.every((c) => c.company === "Zioxi" && c.mobile === "44 1844 280123")).toBe(true);
      expect(zioxi.some((c) => c.country === "Egypt")).toBe(false);
      expect(zagg.some((c) => zioxi.some((z) => z.fullName === c.fullName))).toBe(false);
      for (const d of ["zagg.com", "zioxi.com"]) expect(alwaysShowContactIcons(d)).toBe(true);
    });

    it("wires email + LinkedIn for the directory contacts", () => {
      const zagg = getCompanyContacts("zagg.com", {
        companyName: "ZAGG", firstName: "Kate", lastName: "Ryan", designation: "Channel and Events Marketing Manager",
        email: "kate.ryan@zagg.com", phone: "+1-800-700-9244", country: "United States",
        personLinkedInUrl: "https://www.linkedin.com/in/kate-ryan-a5a306124",
        companyLinkedInUrl: "https://www.linkedin.com/company/zagg-international/",
      })!;
      expect(zagg.find((c) => c.fullName === "Kate Ryan")).toMatchObject({
        messagingUrl: "mailto:kate.ryan@zagg.com",
        personLinkedInUrl: "https://www.linkedin.com/in/kate-ryan-a5a306124",
      });
    });
  });

  describe("2026-12-03 Aestetica Napoli exhibitors from contacts_all_companies.xlsx", () => {
    const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
    const forName = (companyName: string) => getCompanyContacts(null, { companyName, ...empty });

    it("finds each exhibitor by its exact (website-less) name with only its own contacts", () => {
      const bio = forName("BIOTEC ITALIA")!;
      expect(bio).toHaveLength(58);
      expect(bio.every((c) => c.company === "Biotec Italia" && c.mobile === null)).toBe(true);
      expect(forName("Aesthetic Systems")!.map((c) => c.fullName)).toEqual(["Dalila Gargaro"]);
      const manMade = forName("18.21 MAN MADE")!;
      expect(manMade).toHaveLength(4);
      expect(manMade.slice(0, 2).map((c) => c.fullName)).toEqual(["Aston L.", "Joycelynn G."]);
      expect(forName("Alma Academy")!).toHaveLength(5);
      for (const n of ["BIOTEC ITALIA", "Aesthetic Systems", "18.21 MAN MADE", "Alma Academy"]) {
        expect(alwaysShowContactIcons(null, n)).toBe(true);
      }
    });

    it("imports all 109 workbook rows with no mobile numbers (owner: keep blank)", async () => {
      const keys = ["1821manmade", "aestheticsystems", "alfamedical-aestetica", "almaacademy", "beautyservices", "biotecitalia"];
      const counts = await Promise.all(
        keys.map(async (k) => (await import(`@/data/company-contacts/${k}.json`)).default.contacts as Array<{ mobile: string | null }>)
      );
      expect(counts.map((c) => c.length)).toEqual([4, 1, 25, 5, 16, 58]);
      expect(counts.flat()).toHaveLength(109);
      expect(counts.flat().every((c) => c.mobile === null)).toBe(true);
    });

    it("links Alfa Medical to the Aestetica Napoli record only, by exhibitor id", () => {
      const aestetica = getCompanyContacts(null, { companyName: "ALFA MEDICAL", id: "c5a11e5e-3668-4d6f-8f15-9a495d0de6da", ...empty })!;
      expect(aestetica).toHaveLength(25);
      expect(alwaysShowContactIcons(null, "ALFA MEDICAL", "c5a11e5e-3668-4d6f-8f15-9a495d0de6da")).toBe(true);
      // Same name at CCR London / Salon Look Madrid: no list.
      expect(getCompanyContacts(null, { companyName: "Alfa Medical", id: "1f2f2389-0000-0000-0000-000000000000", ...empty })).toBeNull();
      expect(forName("ALFA MEDICAL")).toBeNull();
    });

    it("shows Beauty Services' 16 contacts on the Aestetica 'Beauty Service' record, by exhibitor id", () => {
      const id = "75521e35-eff4-4149-a903-a0a33423d972";
      const list = getCompanyContacts(null, { companyName: "Beauty Service", id, ...empty })!;
      expect(list).toHaveLength(16);
      expect(list.every((c) => c.company === "Beauty Services" && c.mobile === null && c.email === null)).toBe(true);
      expect(alwaysShowContactIcons(null, "Beauty Service", id)).toBe(true);
      // Never by name: not the Lalique exhibitor, and not a bare name lookup.
      expect(getCompanyContacts("lalique-group.com")).toBeNull();
      expect(forName("Lalique Beauty Services")).toBeNull();
      expect(forName("Beauty Service")).toBeNull();
      expect(forName("Beauty Services")).toBeNull();
    });
  });

  describe("2026-12-03 ADF Congrès Paris dental exhibitors from contacts_added_to_excel.xlsx", () => {
    const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
    const acteonId = "5d2adfa9-2302-4455-add5-922871b7ec73";

    it("imports all 347 rows, each company with only its own contacts", () => {
      const lists: Array<[string, string, number]> = [
        ["3ddentalstore.fr", "3D Dental Store", 19],
        ["3dcelo.com", "3Dcelo", 23],
        ["3mc-concept.fr", "3MC Concept", 5],
        ["3shape.com", "3Shape", 100],
        ["a-dec.fr", "A-dec", 100],
      ];
      let total = 0;
      for (const [domain, company, n] of lists) {
        const list = getCompanyContacts(domain)!;
        expect(list).toHaveLength(n);
        expect(list.every((c) => c.company === company)).toBe(true);
        expect(alwaysShowContactIcons(domain)).toBe(true);
        total += n;
      }
      const acteon = getCompanyContacts("linktr.ee", { companyName: "ACTEON GROUP", id: acteonId, ...empty })!;
      expect(acteon).toHaveLength(100);
      expect(acteon.every((c) => c.company === "Acteon Group" && c.mobile === null)).toBe(true);
      expect(acteon[0].fullName).toBe("Remi Poncet");
      expect(total + acteon.length).toBe(347);
    });

    it("gives 3Dcelo and A-dec their own numbers and no one else's", () => {
      expect(getCompanyContacts("3dcelo.com")!.every((c) => c.mobile === "+33188468250")).toBe(true);
      // Leading "+" and leading zero preserved; the superseded number appears nowhere.
      const all = ["3ddentalstore.fr", "3dcelo.com", "3mc-concept.fr", "3shape.com", "a-dec.fr"].flatMap((d) => getCompanyContacts(d)!);
      expect(all.some((c) => c.mobile === "8884567890")).toBe(false);
      expect(getCompanyContacts("a-dec.fr")!.every((c) => c.mobile === "0148133738")).toBe(true);
      for (const domain of ["3ddentalstore.fr", "3mc-concept.fr", "3shape.com"]) {
        expect(getCompanyContacts(domain)!.every((c) => c.mobile === null)).toBe(true);
      }
    });

    it("never attaches Acteon by linktr.ee or name, and leaves other A-dec/Acteon exhibitors alone", () => {
      expect(getCompanyContacts("linktr.ee")).toBeNull();
      expect(getCompanyContacts("linktr.ee", { companyName: "ACTEON GROUP", id: "other-id", ...empty })).toBeNull();
      expect(getCompanyContacts("acteon.com")).toBeNull();
      expect(getCompanyContacts("acteongroup.co.uk")).toBeNull();
      expect(getCompanyContacts("unitedkingdom.a-dec.com")).toBeNull();
      expect(getCompanyContacts(null, { companyName: "A-dec Dental UK Ltd", ...empty })).toBeNull();
      expect(alwaysShowContactIcons("linktr.ee", "ACTEON GROUP", acteonId)).toBe(true);
      expect(alwaysShowContactIcons("linktr.ee", "ACTEON GROUP")).toBe(false);
    });
  });

  describe("Advanced Engineering Belgium 2027 (Prospeo_Company_Contacts_Ready.xlsx)", () => {
    const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
    // [CRM exhibitor id, CRM name, website domain or null, sheet company name, source rows]
    const companies: [string, string, string | null, string, number][] = [
      ["21bdd992-17ab-4911-a88d-ee8bac2c9d7d", "4C Creative CadCam Consultants", "4cccc.nl", "4C Creative CadCam Consultants", 1],
      ["c85fac38-625b-4852-a88b-e10ce2757168", "7c7 Engineering", "7c7engineering.com", "7c7 Engineering - Electronic Design", 3],
      ["4b481138-444e-4f9e-b02e-b0acd18353ae", "Alcom Electronics BE", null, "Alcom electronics Belgium", 98],
      ["df8ba235-b917-4736-92e2-39b9e7b0d960", "Brabant Engineering", null, "Brabant Engineering - Neitraco Groep", 29],
      ["6fd142f0-146d-46cb-952c-cd3d58be1755", "Comdes Componenten BV", null, "Comdes Componenten BV", 13],
      ["28b4bb13-d036-464e-b5ca-7286b7bebc91", "Demcon", null, "Demcon", 84],
      ["512a6ab8-5dce-41d5-82b7-4d19b8673640", "EBV ELEKTRONIK", null, "EBV Elektronik", 100],
      ["9b72b593-7749-4f30-9f1d-6ee5da4344d1", "Eurocircuits", null, "Eurocircuits", 48],
      ["8762c071-6d7d-4125-ac47-23ff20934119", "Group SSL Europe", null, "Group SSL Europe", 2],
      ["496150c4-fd97-4144-9583-6524d92d0836", "Innomatix", null, "Innomatix", 7],
      ["228137bd-9372-49c4-bf99-123dcd6fd338", "Invisto", null, "Invisto", 6],
      ["a8ca2bc4-3975-400a-8dfb-32b758974329", "Isatronick", null, "Isatronick Bv", 5],
    ];

    it("files all 396 contacts under the right exhibitor, in Sl.No order, each with both icons", () => {
      let total = 0;
      const names = new Set<string>();
      for (const [id, crmName, domain, sheetName, rows] of companies) {
        const list = getCompanyContacts(domain, { companyName: crmName, id, ...empty })!;
        expect(list, crmName).toHaveLength(rows);
        expect(list.every((c) => c.company === sheetName)).toBe(true);
        // People-tab order follows the sheet's Sl.No, no repeats.
        const slNos = list.map((c) => (c as { slNo?: number }).slNo!);
        expect(slNos).toEqual([...slNos].sort((a, b) => a - b));
        expect(new Set(slNos).size).toBe(rows);
        // No mobile numbers were supplied: blank, never a placeholder.
        expect(list.every((c) => c.mobile === null && c.email === null)).toBe(true);
        expect(alwaysShowContactIcons(domain, crmName, id)).toBe(true);
        for (const c of list) names.add(`${sheetName}|${c.fullName}`);
        total += rows;
      }
      expect(total).toBe(396);
      expect(names.size).toBe(396);
    });

    it("puts the country, not the city, in Country (the export shifted the two columns)", () => {
      const demcon = getCompanyContacts(null, { companyName: "Demcon", id: "28b4bb13-d036-464e-b5ca-7286b7bebc91", ...empty })!;
      const manon = demcon.find((c) => c.fullName === "Manon Nijhuis")! as { country: string | null; city?: string };
      expect(manon.country).toBe("Netherlands");
      expect(manon.city).toBe("Enschede");
      const fourC = getCompanyContacts("4cccc.nl", { companyName: "4C Creative CadCam Consultants", id: "21bdd992-17ab-4911-a88d-ee8bac2c9d7d", ...empty })!;
      expect(fourC[0].country).toBe("Netherlands");
    });

    it("leaves the same companies at other shows untouched", () => {
      // 4C at METSTRADE shares the 4cccc.nl domain; Eurocircuits is also at Elektronikmässan.
      expect(getCompanyContacts("4cccc.nl", { companyName: "4C Creative Cad Cam Consultants", id: "a987dae0-1abc-4c36-976a-5a52402c39f5", ...empty })).toBeNull();
      expect(alwaysShowContactIcons("4cccc.nl", "4C Creative Cad Cam Consultants", "a987dae0-1abc-4c36-976a-5a52402c39f5")).toBe(false);
      expect(getCompanyContacts(null, { companyName: "Eurocircuits", id: "f76db731-065d-44de-abff-7a134897e2ff", ...empty })).toBeNull();
      expect(getCompanyContacts("macawi.com", { companyName: "DEMCON macawi respiratory systems BV", id: "0c7162bb-2668-4961-9c32-37a5d8a9bce7", ...empty })).toBeNull();
    });
  });

  describe("Advanced Engineering Belgium 2027 (KUK_NCAB_Contacts.xlsx)", () => {
    const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
    type Row = { slNo?: number; city?: string | null; industry?: string | null; seniority?: string | null };
    const companies: [string, string, string, number][] = [
      ["dfbef6cf-b5ac-43a5-97ab-edd59f4f9319", "KUK Coils", "KUK Coils", 67],
      ["db8aa465-5121-4397-87f3-2218534115e4", "NCAB Group Benelux", "NCAB Group Benelux", 29],
      ["05f9a164-d733-4a3e-b6e6-debcbc5934b4", "Ninix Technologies", "NiniX Technologies", 21],
      ["5d158edf-4450-4f36-a4b0-d604f8274ff9", "Phoenix Contact", "Phoenix Contact USA", 73],
      ["57c2539e-509a-4f60-b7c1-1dfdb31540f1", "Pilipili", "Pilipili", 27],
      ["51a2199d-8cec-4a21-9af3-c159706c219c", "Rutronik", "RUTRONIK Electronics Worldwide", 73],
      ["99b56d7f-0617-4152-b3f4-afb0c6b0d286", "Smans", "Smans", 25],
      ["da4c6cc0-9210-4a42-8df4-b7a00f6ef10a", "Vink BV", "Vink BV (België-Belgique)", 50],
      ["30f90ee2-8b30-4185-9912-637a6c3f0006", "VIRO", "VIRO", 75],
    ];
    const listFor = (id: string, name: string) => getCompanyContacts(null, { companyName: name, id, ...empty })!;

    it("files all 440 contacts under the right exhibitor, in Sl.No order, each with both icons", () => {
      let total = 0;
      for (const [id, crmName, sheetName, rows] of companies) {
        const list = listFor(id, crmName);
        expect(list, crmName).toHaveLength(rows);
        expect(list.every((c) => c.company === sheetName)).toBe(true);
        const slNos = list.map((c) => (c as Row).slNo!);
        expect(slNos).toEqual([...slNos].sort((a, b) => a - b));
        expect(new Set(slNos).size).toBe(rows);
        expect(list.every((c) => c.mobile === null && c.email === null)).toBe(true);
        expect(alwaysShowContactIcons(null, crmName, id)).toBe(true);
        total += rows;
      }
      expect(total).toBe(440);
    });

    it("reads the shifted columns as what they hold and drops echoed cells", () => {
      const kuk = listFor("dfbef6cf-b5ac-43a5-97ab-edd59f4f9319", "KUK Coils");
      const andreas = kuk.find((c) => c.fullName === "Andreas Wild")! as Row & { country: string | null };
      expect([andreas.country, andreas.city, andreas.seniority]).toEqual(["Switzerland", "Appenzell", "Head"]);
      // "No emailNo mobile" in the stray column fills both statuses.
      expect(kuk.find((c) => c.fullName === "Michael Grevinga")!).toMatchObject({ emailStatus: "No email", mobileStatus: "No mobile" });
      // Both Hajal Ganbali rows are kept: different titles and cities.
      expect(kuk.filter((c) => c.fullName === "Hajal Ganbali").map((c) => c.jobTitle)).toEqual(["Logistics Manager", "مساعد"]);
      const greg = listFor("5d158edf-4450-4f36-a4b0-d604f8274ff9", "Phoenix Contact").find((c) => c.fullName === "Greg Dixson")! as Row;
      expect([greg.city, greg.industry]).toEqual([null, null]);
    });

    it("leaves the same companies at other shows untouched", () => {
      expect(getCompanyContacts("kukcoils.com", { companyName: "KUK Coils", id: "83993a41-0489-4f5e-96b1-c5660d53982c", ...empty })).toBeNull();
      expect(getCompanyContacts(null, { companyName: "KUK Coils", id: "b9fdf2fe-2e1b-4e56-b673-f5f32e494232", ...empty })).toBeNull();
      expect(getCompanyContacts(null, { companyName: "Rutronik Inc.", id: "d2ec4a25-bba1-40c5-af39-ca31f19d69e6", ...empty })).toBeNull();
      expect(getCompanyContacts(null, { companyName: "Phoenix Contact", id: "2e1b04e1-93fa-485e-a60b-0bf87ced9b4e", ...empty })).toBeNull();
      expect(getCompanyContacts("viro-group.com", { companyName: "VIRO Osnabrück GmbH", id: "9ec56477-0f10-4c2f-89c0-8771eaae0983", ...empty })).toBeNull();
      expect(alwaysShowContactIcons(null, "KUK Coils", "b9fdf2fe-2e1b-4e56-b673-f5f32e494232")).toBe(false);
    });
  });

  describe("Adhesion & Bonding Expo Tokyo 2026 — ADEKA (Adeka_Corporation_Contacts.xlsx)", () => {
    const empty = { firstName: null, lastName: null, designation: null, email: null, phone: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null };
    const adekaId = "96ff7466-75ee-4d19-b9b7-803f1985c45c";

    it("shows all 44 contacts in Sl.No order with both icons, no invented email or mobile", () => {
      const list = getCompanyContacts(null, { companyName: "ADEKA CORPORATION", id: adekaId, ...empty })!;
      expect(list).toHaveLength(44);
      expect(list.map((c) => (c as { slNo?: number }).slNo)).toEqual(Array.from({ length: 44 }, (_, i) => i + 1));
      expect(list.every((c) => c.company === "Adeka Corporation" && c.email === null && c.mobile === null && c.personLinkedInUrl === null)).toBe(true);
      expect(alwaysShowContactIcons(null, "ADEKA CORPORATION", adekaId)).toBe(true);
      // Japanese text kept exactly, including the ideographic space.
      expect(list.some((c) => c.fullName === "陽平 稲垣")).toBe(true);
      expect(list.some((c) => c.jobTitle === "研究企画部　カーボンニュートラル技術開発グループ")).toBe(true);
    });

    it("leaves ADEKA records at other shows untouched", () => {
      expect(getCompanyContacts("adeka.eu", { companyName: "ADEKA Europe GmbH", id: "fe7bc3af-8383-4374-a006-3d4972f8f79f", ...empty })).toBeNull();
      expect(getCompanyContacts(null, { companyName: "ADEKA", id: "01f6df2a-b248-4047-b4a4-56ca6b69cbcb", ...empty })).toBeNull();
      expect(getCompanyContacts(null, { companyName: "ADEKA CORPORATION", id: "some-other-id", ...empty })).toBeNull();
      expect(alwaysShowContactIcons(null, "ADEKA CORPORATION", "some-other-id")).toBe(false);
    });
  });

  it("returns null for companies without an imported list", () => {
    expect(getCompanyContacts("example-no-list.com")).toBeNull();
    expect(getCompanyContacts(null)).toBeNull();
  });
});
