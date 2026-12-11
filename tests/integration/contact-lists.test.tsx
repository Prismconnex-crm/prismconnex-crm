import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { contactListKey, isContactListKey, resetContactKeyForTests } from "@/lib/contact-lists/contact-key";
import { emailHash } from "@/lib/contact-reveal/token";
import { filterLists, hasListNamed, saveMessage, selectionChanged, summarizeLists } from "@/components/contact-lists/list-logic";
import { CompanyPeopleTable } from "@/components/crm/company-people-table";
import type { CompanyContactView } from "@/lib/companies/company-contacts";
import { SetContactListsSchema, type ContactListDTO } from "@/models/contact-list";
import { resolveTenant } from "@/lib/auth/tenant";
import { ContactListRepository } from "@/repositories/contact-list.repository";
import { ContactListService, listNameKey } from "@/services/contact-list.service";
import { POST as createListRoute } from "@/app/api/contact-lists/route";
import { POST as lookupRoute } from "@/app/api/contact-lists/lookup/route";
import { PUT as membershipsRoute } from "@/app/api/contact-lists/memberships/route";
import { explainContactListError } from "@/lib/contact-lists/errors";

/**
 * "Add to list" on a company's People tab: real, workspace-scoped lists, a
 * contact on a list at most once, add and remove in one save, and a key that
 * never exposes a masked email.
 */

vi.mock("@/lib/auth/tenant", () => ({ resolveTenant: vi.fn() }));
vi.mock("@/lib/audit/audit.service", () => ({ AuditService: { log: vi.fn() } }));
vi.mock("@/repositories/contact-list.repository", () => ({
    ContactListRepository: {
        listForWorkspace: vi.fn(),
        membershipsFor: vi.fn(),
        findByNameKey: vi.fn(),
        create: vi.fn(),
        ownedListIds: vi.fn(),
        setMemberships: vi.fn(),
    },
}));

const WS = "ws_1";
const admin = { userId: "u1", email: "a@b.c", workspaceId: WS, role: "ADMIN" };
const viewer = { ...admin, role: "VIEWER" };
const row = (id: string, name: string, members = 0) => ({ id, name, createdAt: new Date("2026-12-01T00:00:00Z"), _count: { members } });
const dto = (id: string, name: string): ContactListDTO => ({ id, name, memberCount: 0, createdAt: "2026-12-01T00:00:00.000Z" });

beforeEach(() => resetContactKeyForTests());
afterEach(() => vi.clearAllMocks());

describe("contact list keys", () => {
    it("is stable per person and identical however the email is written", () => {
        const a = contactListKey({ email: "Indrani@4Matrix.com ", fullName: "Indrani" });
        expect(a).toBe(contactListKey({ email: "indrani@4matrix.com", fullName: "Someone else" }));
        expect(isContactListKey(a)).toBe(true);
    });

    it("never contains or equals a plain hash of the email (a guessable key would leak masked addresses)", () => {
        const key = contactListKey({ email: "indrani@4matrix.com", fullName: "Indrani" })!;
        expect(key).not.toMatch(/indrani|4matrix/i);
        expect(key).not.toContain(emailHash("indrani@4matrix.com"));
    });

    it("falls back to the LinkedIn profile, then name at company, and gives up with neither", () => {
        const byLinkedIn = contactListKey({ fullName: "A", personLinkedInUrl: "https://www.linkedin.com/in/jane-doe/?trk=x" });
        expect(byLinkedIn).toBe(contactListKey({ fullName: "B", personLinkedInUrl: "http://uk.linkedin.com/in/Jane-Doe" }));
        const byName = contactListKey({ fullName: "Jane  Doe", company: "Acme" });
        expect(byName).toBe(contactListKey({ fullName: "jane doe" }, "ACME"));
        expect(byName).not.toBe(contactListKey({ fullName: "Jane Doe", company: "Other" }));
        expect(contactListKey({ fullName: "Jane Doe" })).toBeNull();
    });

    it("changes with AUTH_SECRET, so keys cannot be computed without the server", () => {
        const before = contactListKey({ email: "a@b.com", fullName: "A" });
        vi.stubEnv("AUTH_SECRET", "another-secret");
        resetContactKeyForTests();
        expect(contactListKey({ email: "a@b.com", fullName: "A" })).not.toBe(before);
        vi.unstubAllEnvs();
        resetContactKeyForTests();
    });
});

describe("list logic", () => {
    const lists = [dto("l3", "Hot leads"), dto("l2", "BETT 2027"), dto("l1", "Partners")];

    it("summarises as the first list name plus +N, in list order, ignoring vanished lists", () => {
        expect(summarizeLists([], lists)).toEqual({ first: null, extra: 0, names: [] });
        expect(summarizeLists(["l1"], lists)).toMatchObject({ first: "Partners", extra: 0 });
        expect(summarizeLists(["l1", "l3", "gone"], lists)).toEqual({ first: "Hot leads", extra: 1, names: ["Hot leads", "Partners"] });
    });

    it("searches case-insensitively and detects taken names", () => {
        expect(filterLists(lists, "bett").map((l) => l.id)).toEqual(["l2"]);
        expect(filterLists(lists, "  ")).toHaveLength(3);
        expect(hasListNamed(lists, "  hot   LEADS ")).toBe(true);
        expect(hasListNamed(lists, "Cold")).toBe(false);
    });

    it("enables Save only when the selection changed", () => {
        expect(selectionChanged(["a", "b"], ["b", "a"])).toBe(false);
        expect(selectionChanged(["a"], ["a", "b"])).toBe(true);
        expect(selectionChanged(["a"], [])).toBe(true);
    });

    it("words the save toast from what changed", () => {
        expect(saveMessage("Jane", 1, 0)).toBe("Jane added to 1 list.");
        expect(saveMessage("Jane", 0, 2)).toBe("Jane removed from 2 lists.");
        expect(saveMessage("Jane", 2, 1)).toBe("Jane: added to 2 and removed from 1 list.");
    });
});

describe("ContactListService", () => {
    it("returns every list, each contact's memberships, and whether the member may edit", async () => {
        vi.mocked(ContactListRepository.listForWorkspace).mockResolvedValue([row("l2", "B", 3), row("l1", "A", 1)]);
        vi.mocked(ContactListRepository.membershipsFor).mockResolvedValue([
            { contactKey: "k1.x", listId: "l1" },
            { contactKey: "k1.x", listId: "l2" },
        ]);
        const result = await new ContactListService(admin).lookup({ contactKeys: ["k1.x", "k1.x"] });
        expect(result.lists).toEqual([
            { id: "l2", name: "B", memberCount: 3, createdAt: "2026-12-01T00:00:00.000Z" },
            { id: "l1", name: "A", memberCount: 1, createdAt: "2026-12-01T00:00:00.000Z" },
        ]);
        expect(result.memberships).toEqual({ "k1.x": ["l1", "l2"] });
        expect(result.canEdit).toBe(true);
        expect(ContactListRepository.membershipsFor).toHaveBeenCalledWith(WS, ["k1.x"]);

        const asViewer = await new ContactListService(viewer).lookup({ contactKeys: [] });
        expect(asViewer.canEdit).toBe(false);
    });

    it("creates a list with a case-insensitive unique name, and refuses a taken one with 409", async () => {
        vi.mocked(ContactListRepository.findByNameKey).mockResolvedValueOnce(null);
        vi.mocked(ContactListRepository.create).mockResolvedValue(row("l9", "BETT 2027"));
        const list = await new ContactListService(admin).create({ name: "  BETT   2027 " });
        expect(list.name).toBe("BETT 2027");
        expect(ContactListRepository.create).toHaveBeenCalledWith({ workspaceId: WS, name: "BETT 2027", nameKey: "bett 2027", createdById: "u1" });

        vi.mocked(ContactListRepository.findByNameKey).mockResolvedValueOnce(row("l9", "BETT 2027"));
        const error = await new ContactListService(admin).create({ name: "bett 2027" }).catch((e) => e);
        expect(error.statusCode).toBe(409);
        expect(listNameKey(" A  b ")).toBe("a b");
    });

    it("turns a concurrent duplicate insert into the same 409", async () => {
        vi.mocked(ContactListRepository.findByNameKey).mockResolvedValue(null);
        vi.mocked(ContactListRepository.create).mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
        const error = await new ContactListService(admin).create({ name: "X" }).catch((e) => e);
        expect(error.statusCode).toBe(409);
    });

    it("sets a contact's lists exactly (deduplicated), only to the workspace's own lists", async () => {
        vi.mocked(ContactListRepository.ownedListIds).mockResolvedValue(new Set(["l1", "l2"]));
        vi.mocked(ContactListRepository.setMemberships).mockResolvedValue({ added: 1, removed: 1 });
        vi.mocked(ContactListRepository.listForWorkspace).mockResolvedValue([row("l2", "B"), row("l1", "A")]);
        const contact = { contactKey: "k1.x", fullName: "Jane", company: "Acme", jobTitle: null, exhibitorId: "ex1" };

        const result = await new ContactListService(admin).setContactLists({ contact, listIds: ["l1", "l2", "l1"] });
        expect(result).toMatchObject({ contactKey: "k1.x", listIds: ["l1", "l2"], added: 1, removed: 1 });
        expect(ContactListRepository.setMemberships).toHaveBeenCalledWith({
            workspaceId: WS,
            addedById: "u1",
            listIds: ["l1", "l2"],
            contact: { contactKey: "k1.x", fullName: "Jane", company: "Acme", jobTitle: null, exhibitorId: "ex1" },
        });

        vi.mocked(ContactListRepository.ownedListIds).mockResolvedValue(new Set(["l1"]));
        const foreign = await new ContactListService(admin).setContactLists({ contact, listIds: ["l1", "other-ws-list"] }).catch((e) => e);
        expect(foreign.statusCode).toBe(400);
        expect(ContactListRepository.setMemberships).toHaveBeenCalledTimes(1);
    });

    it("lets viewers read but not create lists or change memberships", async () => {
        const contact = { contactKey: "k1.x", fullName: "Jane" };
        expect((await new ContactListService(viewer).create({ name: "X" }).catch((e) => e)).statusCode).toBe(403);
        expect((await new ContactListService(viewer).setContactLists({ contact, listIds: [] }).catch((e) => e)).statusCode).toBe(403);
        expect(ContactListRepository.create).not.toHaveBeenCalled();
        expect(ContactListRepository.setMemberships).not.toHaveBeenCalled();
    });
});

describe("contact list routes", () => {
    const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
    const key = contactListKey({ email: "a@b.com", fullName: "A" })!;

    it("401 without a session", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(resolveTenant).mockResolvedValue(null);
        expect((await lookupRoute(post({ contactKeys: [] }))).status).toBe(401);
        expect((await createListRoute(post({ name: "X" }))).status).toBe(401);
    });

    it("names an unapplied migration instead of a bare Internal Server Error", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(resolveTenant).mockResolvedValue(admin as never);
        vi.mocked(ContactListRepository.listForWorkspace).mockRejectedValue(
            Object.assign(new Error("The table `public.ContactList` does not exist in the current database."), {
                code: "P2021",
                meta: { modelName: "ContactList", table: "public.ContactList" },
            })
        );
        vi.mocked(ContactListRepository.membershipsFor).mockResolvedValue([]);
        const res = await lookupRoute(post({ contactKeys: [] }));
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.error.message).toContain("20261210120000_contact_lists");
        expect(body.error.details).toEqual({ code: "CONTACT_LISTS_NOT_MIGRATED" });

        // Anything else is left for jsonError as before.
        const other = Object.assign(new Error("x"), { code: "P2021", meta: { table: "public.Lead" } });
        expect(explainContactListError(other)).toBe(other);
    });

    it("validates input: blank names, malformed contact keys", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(resolveTenant).mockResolvedValue(admin as never);
        expect((await createListRoute(post({ name: "   " }))).status).toBe(400);
        expect((await lookupRoute(post({ contactKeys: ["indrani@4matrix.com"] }))).status).toBe(400);
        expect(SetContactListsSchema.safeParse({ contact: { contactKey: key, fullName: "A" }, listIds: [] }).success).toBe(true);
    });

    it("creates a list (201) and saves memberships through the service", async () => {
        vi.mocked(resolveTenant).mockResolvedValue(admin as never);
        vi.mocked(ContactListRepository.findByNameKey).mockResolvedValue(null);
        vi.mocked(ContactListRepository.create).mockResolvedValue(row("l1", "Hot"));
        const created = await createListRoute(post({ name: "Hot" }));
        expect(created.status).toBe(201);
        expect(await created.json()).toMatchObject({ id: "l1", name: "Hot" });

        vi.mocked(ContactListRepository.ownedListIds).mockResolvedValue(new Set(["l1"]));
        vi.mocked(ContactListRepository.setMemberships).mockResolvedValue({ added: 1, removed: 0 });
        vi.mocked(ContactListRepository.listForWorkspace).mockResolvedValue([row("l1", "Hot", 1)]);
        const res = await membershipsRoute(
            new Request("http://x", { method: "PUT", body: JSON.stringify({ contact: { contactKey: key, fullName: "A" }, listIds: ["l1"] }) })
        );
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ listIds: ["l1"], added: 1, lists: [{ id: "l1", memberCount: 1 }] });
    });
});

describe("People table Lists column", () => {
    const base: CompanyContactView = {
        fullName: "Jane Doe",
        company: "Acme",
        jobTitle: "Engineer",
        email: null,
        mobile: null,
        country: "United Kingdom",
        personLinkedInUrl: null,
        companyLinkedInUrl: null,
    };
    const headers = (html: string) => Array.from(html.matchAll(/<th[^>]*>([^<]*)<\/th>/g), (m) => m[1]);
    const cells = (html: string) => Array.from(html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g), (m) => m[1]);

    it("adds LISTS immediately after COUNTRY, leaving the existing columns as they were", () => {
        const html = renderToStaticMarkup(<CompanyPeopleTable contacts={[base]} />);
        expect(headers(html)).toEqual([
            "Full Name",
            "Contact LinkedIn",
            "Company",
            "Company LinkedIn",
            "Job Title",
            "Email ID",
            "Mobile Number",
            "Country",
            "Lists",
        ]);
        expect(cells(html)[7]).toContain("United Kingdom");
    });

    it("renders a live list-plus button for a contact with a key, in the LinkedIn button box", () => {
        const html = renderToStaticMarkup(<CompanyPeopleTable contacts={[{ ...base, listKey: "k1.abc" }]} />);
        const lists = cells(html)[8];
        expect(lists).toContain('aria-label="Add Jane Doe to a list"');
        expect(lists).toMatch(/size-9[^"]*rounded-\[8px\]/);
        expect(lists).not.toContain('aria-disabled="true"');
    });

    it("renders an inert button when the contact cannot be identified", () => {
        const lists = cells(renderToStaticMarkup(<CompanyPeopleTable contacts={[base]} />))[8];
        expect(lists).toContain('aria-disabled="true"');
        expect(lists).toContain("can&#x27;t be added to a list");
    });
});
