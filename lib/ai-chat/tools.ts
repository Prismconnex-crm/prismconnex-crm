import type { ProtectedEmail, ProtectEmail } from "@/models/contact-reveal";
import type { ExhibitorProfile } from "@/lib/exhibitors/profile";
import type { FormattedCompany } from "@/lib/companies/search";
import type { Person } from "@/types/people";
import type { FindShowEvent } from "@/types/find-shows";
import { companyPeopleHref } from "@/lib/people/company-people-link";
import { describeEmailForModel } from "./email-guard";
import type { CopilotLink, ToolDefinition, ToolExecutor } from "./types";

/**
 * Read-only tools for the Prism AI Copilot.
 *
 * Scope: companies, exhibitors, events and people are the app's SHARED
 * discovery datasets (every page reads them unscoped, see CLAUDE.md); deals
 * are workspace data and are always filtered by the caller's workspaceId,
 * which comes from resolveTenant() — never from the model or the request.
 *
 * Every contact email passes through the workspace's reveal rules first
 * (ContactRevealService.protector): the model sees exactly what the UI would
 * show this workspace, and masked addresses stay masked. Nothing here writes.
 *
 * Data access is injected (`deps`) so the tests run with no database.
 */

export type CopilotViewer = { workspaceId: string; userId: string | null };

type DealRow = { id: string; name: string; stage: string; amount: number; closeDate: Date | null; updatedAt: Date; company: { name: string } | null };
type ExhibitorRow = {
    id: string;
    companyName: string;
    eventSlug: string;
    standNumber: string | null;
    country: string | null;
    websiteUrl: string | null;
    industry: string | null;
};

export type CopilotToolDeps = {
    searchCompanies: (filters: { namePrefix: string | null; keywords: string[]; country: string | null; category: string | null }, limit: number) => Promise<FormattedCompany[]>;
    findExhibitors: (query: string, eventSlug: string | null, limit: number) => Promise<ExhibitorRow[]>;
    loadExhibitorProfile: (id: string, viewer: CopilotViewer) => Promise<ExhibitorProfile | null>;
    events: () => readonly FindShowEvent[];
    eventName: (slug: string) => string | null;
    people: () => readonly Person[];
    findDeals: (workspaceId: string, stage: string | null, query: string | null, limit: number) => Promise<DealRow[]>;
    protector: (viewer: CopilotViewer, emails: Array<string | null | undefined>) => Promise<ProtectEmail>;
};

const MAX_ROWS = 10;

export const COPILOT_TOOLS: ToolDefinition[] = [
    {
        name: "search_companies",
        description:
            "Search the company discovery dataset. Name matching is PREFIX-only (\"Acm\" finds \"Acme\"); use keywords for topics found in names/tags. Returns up to 10 companies.",
        parameters: {
            type: "object",
            properties: {
                name_prefix: { type: "string", description: "Start of the company name." },
                keywords: { type: "array", items: { type: "string" }, description: "Terms matched against name and tags, all required." },
                country: { type: "string", description: "Exact country name, e.g. \"United Kingdom\"." },
                category: { type: "string", description: "Exact category, e.g. \"Education\"." },
                limit: { type: "integer", description: "1-10, default 5." },
            },
        },
    },
    {
        name: "search_exhibitors",
        description:
            "Search trade-show exhibitors by company name, industry or country (substring match). Returns exhibitor ids to pass to get_company_profile.",
        parameters: {
            type: "object",
            properties: {
                query: { type: "string", description: "Company name, industry or country." },
                event_slug: { type: "string", description: "Restrict to one event, e.g. \"bett-show-london-2027-01-20\"." },
                limit: { type: "integer", description: "1-10, default 5." },
            },
            required: ["query"],
        },
    },
    {
        name: "get_company_profile",
        description:
            "Full profile of one exhibitor company: description, industry, stand, the show it exhibits at, firmographics, and its contacts (name, job title, LinkedIn, email as visible to this workspace). Use for summaries and outreach drafts.",
        parameters: {
            type: "object",
            properties: { exhibitor_id: { type: "string", description: "Id from search_exhibitors or the page context." } },
            required: ["exhibitor_id"],
        },
    },
    {
        name: "search_events",
        description: "Search the trade-show catalog by free text, country and date range. Returns up to 10 events.",
        parameters: {
            type: "object",
            properties: {
                query: { type: "string", description: "Free text: industry, name, city." },
                country: { type: "string", description: "Exact country name." },
                date_from: { type: "string", description: "ISO date YYYY-MM-DD, inclusive." },
                date_to: { type: "string", description: "ISO date YYYY-MM-DD, inclusive." },
                limit: { type: "integer", description: "1-10, default 5." },
            },
        },
    },
    {
        name: "search_people",
        description: "Search the people (contacts) dataset by free text, job title, company and country. Returns up to 10 people.",
        parameters: {
            type: "object",
            properties: {
                query: { type: "string", description: "Free text over name, title, company, keywords." },
                title: { type: "string", description: "Partial job title, e.g. \"Head of IT\"." },
                company: { type: "string", description: "Exact company name." },
                country: { type: "string", description: "Exact country name." },
                limit: { type: "integer", description: "1-10, default 5." },
            },
        },
    },
    {
        name: "list_deals",
        description: "List this workspace's deals, newest first, optionally by stage or name.",
        parameters: {
            type: "object",
            properties: {
                stage: { type: "string", description: "Pipeline stage as stored, e.g. \"DISCOVERY\" (case-insensitive)." },
                query: { type: "string", description: "Part of the deal name." },
                limit: { type: "integer", description: "1-10, default 10." },
            },
        },
    },
];

function str(value: unknown, max = 200): string | null {
    return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function limitOf(value: unknown, fallback: number): number {
    const n = typeof value === "number" ? Math.trunc(value) : Number.parseInt(String(value ?? ""), 10);
    return Number.isFinite(n) ? Math.min(MAX_ROWS, Math.max(1, n)) : fallback;
}

function isoDate(value: unknown): string | null {
    const s = str(value, 10);
    return s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
}

function clip(text: string | null | undefined, max = 400): string | null {
    if (!text) return null;
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** The URL the Exhibitors tab opens for a company profile (components/events/exhibitors-panel.tsx). */
export function exhibitorProfileHref(id: string, name: string): string {
    const slug =
        name
            .toLowerCase()
            .normalize("NFKD")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "exhibitor";
    return `/app/companies/${slug}?source=bett&exhibitorId=${encodeURIComponent(id)}`;
}

/**
 * One request's tool session. `allowedEmails` collects addresses tools showed
 * as revealed, for the reply filter; `links` collects chips for the UI.
 */
export function createCopilotTools(viewer: CopilotViewer, deps: CopilotToolDeps) {
    const allowedEmails = new Set<string>();
    const links: CopilotLink[] = [];
    const addLink = (label: string, href: string) => {
        if (links.length < 8 && !links.some((l) => l.href === href)) links.push({ label, href });
    };
    const email = (value: ProtectedEmail | null) => describeEmailForModel(value, allowedEmails);

    const execute: ToolExecutor = async (name, args) => {
        switch (name) {
            case "search_companies": {
                const keywords = Array.isArray(args.keywords)
                    ? args.keywords.map((k) => str(k, 60)).filter((k): k is string => !!k).slice(0, 5)
                    : [];
                const rows = await deps.searchCompanies(
                    { namePrefix: str(args.name_prefix, 80), keywords, country: str(args.country, 80), category: str(args.category, 80) },
                    limitOf(args.limit, 5)
                );
                for (const row of rows) if (row.exhibitorId) addLink(row.name, exhibitorProfileHref(row.exhibitorId, row.name));
                return {
                    companies: rows.map((row) => ({
                        name: row.name,
                        exhibitor_id: row.exhibitorId,
                        domain: row.domain || null,
                        category: row.category || null,
                        headquarters: row.headquarters || null,
                        employee_range: row.employeeRange || null,
                        founded: row.founded || null,
                        description: clip(row.description, 300),
                    })),
                };
            }
            case "search_exhibitors": {
                const query = str(args.query, 100);
                if (!query) return { error: "query is required" };
                const rows = await deps.findExhibitors(query, str(args.event_slug, 120), limitOf(args.limit, 5));
                for (const row of rows) addLink(row.companyName, exhibitorProfileHref(row.id, row.companyName));
                return {
                    exhibitors: rows.map((row) => ({
                        exhibitor_id: row.id,
                        name: row.companyName,
                        event: deps.eventName(row.eventSlug) ?? row.eventSlug,
                        stand: row.standNumber,
                        country: row.country,
                        website: row.websiteUrl,
                        industry: row.industry,
                    })),
                };
            }
            case "get_company_profile": {
                const id = str(args.exhibitor_id, 100);
                if (!id) return { error: "exhibitor_id is required" };
                const profile = await deps.loadExhibitorProfile(id, viewer);
                if (!profile) return { error: "No exhibitor with that id." };
                const { exhibitor, event, company } = profile;
                addLink(exhibitor.name, exhibitorProfileHref(exhibitor.id, exhibitor.name));
                const contacts = profile.contacts ?? [];
                if (contacts.length > 5) addLink(`All people at ${exhibitor.name}`, companyPeopleHref(exhibitor.id, exhibitor.name));
                const directoryContact = [exhibitor.firstName, exhibitor.lastName].filter(Boolean).join(" ") || null;
                return {
                    name: exhibitor.name,
                    website: exhibitor.website,
                    country: exhibitor.country,
                    phone: exhibitor.phone,
                    industry: exhibitor.industry,
                    description: clip(exhibitor.description, 1200),
                    company_linkedin: exhibitor.companyLinkedInUrl,
                    trade_show: { name: event.label, location: event.location, dates: event.dates, stand: exhibitor.stand },
                    firmographics: company
                        ? { founded: company.founded, employee_range: company.employeeRange, headquarters: company.headquarters, category: company.category }
                        : null,
                    directory_contact: directoryContact || exhibitor.email
                        ? { name: directoryContact, title: exhibitor.designation, email: email(exhibitor.email), linkedin: exhibitor.personLinkedInUrl }
                        : null,
                    contacts_total: contacts.length,
                    contacts: contacts.slice(0, 25).map((c) => ({
                        name: c.fullName,
                        title: c.jobTitle,
                        country: c.country,
                        linkedin: c.personLinkedInUrl,
                        email: email(c.email),
                    })),
                };
            }
            case "search_events": {
                const query = str(args.query, 100)?.toLowerCase() ?? null;
                const country = str(args.country, 80)?.toLowerCase() ?? null;
                const from = isoDate(args.date_from);
                const to = isoDate(args.date_to);
                const terms = query ? query.split(/\s+/).filter(Boolean) : [];
                const matches = deps
                    .events()
                    .filter((e) => (!country || e.country.toLowerCase() === country))
                    .filter((e) => (!from || (e.endDate || e.startDate) >= from) && (!to || e.startDate <= to))
                    .filter((e) => terms.every((t) => e.searchText.toLowerCase().includes(t)))
                    .sort((a, b) => a.startDate.localeCompare(b.startDate))
                    .slice(0, limitOf(args.limit, 5));
                for (const e of matches) addLink(e.name, `/app/events/${e.slug}`);
                return {
                    events: matches.map((e) => ({
                        name: e.name,
                        dates: e.displayDate,
                        city: e.city,
                        country: e.country,
                        venue: e.venue || null,
                        organizer: e.organizer || null,
                        category: e.primaryCategory,
                        website: e.website || null,
                    })),
                };
            }
            case "search_people": {
                const query = str(args.query, 100)?.toLowerCase() ?? null;
                const title = str(args.title, 80)?.toLowerCase() ?? null;
                const company = str(args.company, 120)?.toLowerCase() ?? null;
                const country = str(args.country, 80)?.toLowerCase() ?? null;
                const terms = query ? query.split(/\s+/).filter(Boolean) : [];
                const matches = deps
                    .people()
                    .filter((p) => !title || p.title.toLowerCase().includes(title))
                    .filter((p) => !company || p.company.toLowerCase() === company)
                    .filter((p) => !country || p.country.toLowerCase() === country)
                    .filter((p) => {
                        if (!terms.length) return true;
                        const hay = `${p.firstName} ${p.lastName} ${p.title} ${p.company} ${p.industry} ${p.keywords.join(" ")}`.toLowerCase();
                        return terms.every((t) => hay.includes(t));
                    })
                    .slice(0, limitOf(args.limit, 5));
                const protect = await deps.protector(viewer, matches.map((p) => p.workEmail));
                return {
                    people: matches.map((p) => ({
                        name: `${p.firstName} ${p.lastName}`.trim(),
                        title: p.title,
                        seniority: p.seniority,
                        company: p.company,
                        industry: p.industry,
                        location: p.location,
                        country: p.country,
                        linkedin: p.linkedinUrl,
                        email: email(protect(p.workEmail)),
                        email_verification: p.verification,
                    })),
                };
            }
            case "list_deals": {
                const rows = await deps.findDeals(
                    viewer.workspaceId,
                    str(args.stage, 40),
                    str(args.query, 100),
                    limitOf(args.limit, 10)
                );
                if (rows.length) addLink("Open deals", "/app/deals");
                return {
                    deals: rows.map((d) => ({
                        name: d.name,
                        stage: d.stage,
                        amount: d.amount,
                        company: d.company?.name ?? null,
                        close_date: d.closeDate?.toISOString().slice(0, 10) ?? null,
                        updated: d.updatedAt.toISOString().slice(0, 10),
                    })),
                };
            }
            default:
                return { error: `Unknown tool ${name}` };
        }
    };

    return { definitions: COPILOT_TOOLS, execute, allowedEmails, links };
}

/** Production data access. Imported lazily so tests never construct a Prisma client. */
export const defaultCopilotToolDeps: CopilotToolDeps = {
    async searchCompanies(filters, limit) {
        const { searchCompanies } = await import("@/lib/companies/search");
        const result = await searchCompanies({
            filters: {
                search: filters.namePrefix,
                keywords: filters.keywords,
                country: filters.country,
                category: filters.category,
                employeeRange: null,
                region: null,
            },
            limit,
            cursor: 0,
        });
        return result.companies;
    },
    async findExhibitors(query, eventSlug, limit) {
        const { prisma } = await import("@/lib/db/prisma");
        return prisma.eventExhibitor.findMany({
            where: {
                ...(eventSlug ? { eventSlug } : {}),
                OR: [
                    { companyName: { contains: query, mode: "insensitive" } },
                    { industry: { contains: query, mode: "insensitive" } },
                    { country: { contains: query, mode: "insensitive" } },
                ],
            },
            select: { id: true, companyName: true, eventSlug: true, standNumber: true, country: true, websiteUrl: true, industry: true },
            orderBy: { companyName: "asc" },
            take: limit,
        });
    },
    async loadExhibitorProfile(id, viewer) {
        const { loadExhibitorProfile } = await import("@/lib/exhibitors/profile");
        return loadExhibitorProfile(id, viewer);
    },
    events() {
        return (require("@/lib/find-shows/catalog") as typeof import("@/lib/find-shows/catalog")).findShowEvents;
    },
    eventName(slug) {
        const { findShowEventsBySlug } = require("@/lib/find-shows/catalog") as typeof import("@/lib/find-shows/catalog");
        return findShowEventsBySlug[slug]?.name ?? null;
    },
    people() {
        return (require("@/lib/people/data") as typeof import("@/lib/people/data")).loadPeople();
    },
    async findDeals(workspaceId, stage, query, limit) {
        const { prisma } = await import("@/lib/db/prisma");
        return prisma.deal.findMany({
            where: {
                workspaceId,
                ...(stage ? { stage: { equals: stage, mode: "insensitive" } } : {}),
                ...(query ? { name: { contains: query, mode: "insensitive" } } : {}),
            },
            select: { id: true, name: true, stage: true, amount: true, closeDate: true, updatedAt: true, company: { select: { name: true } } },
            orderBy: { updatedAt: "desc" },
            take: limit,
        });
    },
    async protector(viewer, emails) {
        const { ContactRevealService } = await import("@/services/contact-reveal.service");
        return ContactRevealService.protector(viewer, emails);
    },
};
