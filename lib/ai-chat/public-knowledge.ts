import messages from "@/messages/en-US.json";
import { localeDetails } from "@/lib/locale";

/**
 * The approved knowledge source for the guest (signed-out) Prism AI Copilot.
 *
 * Everything here is text a visitor can already read on the public website
 * without signing in. It is built from the same messages the public pages
 * render (messages/en-US.json, the default locale), so it stays in step with
 * the site when the copy changes. Nothing in this module reads the database,
 * the session or any workspace data — it imports only static files.
 *
 * Left out on purpose:
 *  - decorative sample data in illustrations (hero dashboard KPIs, the
 *    "deal closed" card, the travel preview's sample event), which are
 *    mock-ups, not facts about Prismconnex;
 *  - form placeholders and validation strings (e.g. "you@company.com");
 *  - the footer's About / Blog / Careers / Contact / legal links, which are
 *    placeholders ("#") with no page behind them.
 *
 * Navigation and sign-in facts below were checked against the pages
 * themselves (app/(public), app/(auth), components/landing, components/auth).
 */

type Msg = typeof messages;
const m: Msg = messages;
const home = m.marketing.home;
const product = m.marketing.product;
const pricing = m.marketing.pricing;
const security = m.marketing.security;
const signIn = m.auth.signIn;
const signUp = m.auth.signUp;

const bullets = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n");

function section(title: string, body: string): string {
    return `## ${title}\n${body.trim()}`;
}

export const PUBLIC_PAGES = [
    { path: "/", label: "Home" },
    { path: "/product", label: "Product" },
    { path: "/pricing", label: "Pricing" },
    { path: "/security", label: "Security" },
    { path: "/find-shows", label: "Find Shows" },
    { path: "/auth/sign-in", label: "Sign in" },
    { path: "/auth/sign-up", label: "Sign up" },
    { path: "/auth/forgot-password", label: "Forgot password" },
] as const;

export function buildPublicKnowledge(): string {
    const languages = localeDetails.map((detail) => detail.label).join(", ");

    return [
        section(
            "About Prismconnex (home page)",
            [
                `${home.hero.badge}. ${home.hero.description}`,
                `Highlights: ${home.hero.bullets.map((b) => b.text).join(", ")}.`,
                `Footer: ${m.marketing.footer.description}`,
                `Figures shown on the home page: ${home.hero.socialProof.count} ${home.hero.socialProof.label}; ${home.stats.items
                    .map((s) => `${s.value} ${s.label}`)
                    .join("; ")}.`,
            ].join("\n")
        ),
        section(
            `${home.personas.titlePrefix} ${home.personas.titleHighlight}`,
            [
                home.personas.description,
                bullets(home.personas.items.map((p) => `${p.title}: ${p.description} Flow: ${p.flow.join(" → ")}.`)),
            ].join("\n")
        ),
        section(
            "Features (home page)",
            [home.features.description, bullets(home.features.items.map((f) => `${f.name}: ${f.desc}`))].join("\n")
        ),
        section(
            `${home.travel.titlePrefix} ${home.travel.titleHighlight}`,
            [
                home.travel.description,
                bullets(home.travel.cards.map((c) => `${c.title}: ${c.bullets.join("; ")}`)),
                home.travel.preview.disclaimer,
            ].join("\n")
        ),
        section(
            `${home.securityStrip.titlePrefix} ${home.securityStrip.titleHighlight} (home page)`,
            [home.securityStrip.description, bullets(home.securityStrip.items.map((s) => `${s.label}: ${s.desc}`))].join("\n")
        ),
        section(
            "Product page (/product)",
            [
                `${product.titlePrefix} ${product.titleHighlight}. ${product.description}`,
                bullets(product.sections.map((s) => `${s.title}: ${s.desc}`)),
                `${product.coreSolutions.eyebrow}: ${product.coreSolutions.description}`,
                bullets(product.coreSolutions.items.map((s) => `${s.title}: ${s.desc}`)),
            ].join("\n")
        ),
        section(
            "Pricing page (/pricing)",
            [
                pricing.description,
                bullets(pricing.plans.map((p) => `${p.name} — ${p.price} (${p.period}): ${p.desc} Includes: ${p.features.join("; ")}. Button: "${p.cta}".`)),
                `${pricing.addons.title}: ${pricing.addons.description}`,
                bullets(pricing.addons.items.map((a) => `${a.name}: ${a.desc}`)),
                "Add-on prices are not published on the website.",
            ].join("\n")
        ),
        section(
            `Pricing FAQ — ${pricing.faq.title}`,
            pricing.faq.items.map((f) => `Q: ${f.question}\nA: ${f.answer}`).join("\n")
        ),
        section(
            "Security page (/security)",
            [
                `${security.subtitle} ${security.description}`,
                security.disclaimer,
                bullets(security.trustBadges.map((b) => `${b.label}: ${b.desc}`)),
                bullets(security.sections.map((s) => `${s.title}: ${s.text}`)),
                `${security.dataNotes.title}: ${security.dataNotes.text}`,
            ].join("\n")
        ),
        section(
            "Find Shows page (/find-shows)",
            "A public directory of worldwide trade shows. Visitors can browse shows, search, and filter by category, country or month, and open a show's page for its details. It is available without signing in."
        ),
        section(
            "Website navigation",
            [
                "Top navigation: Product (/product), Pricing (/pricing), Security (/security), Find Shows (/find-shows), Sign In and Start Free Trial (both open the sign-in page, /auth/sign-in).",
                `The site is available in ${localeDetails.length} languages: ${languages}. A language switcher is in the navigation bar.`,
                'On the home page, "Start Free Trial" opens the sign-in page and "Book a Demo" opens the Product page. There is no separate demo booking form on the website.',
                "The footer links About, Blog, Careers, Contact, Privacy Policy, Terms of Service and Cookie Policy are not published yet: there is no page behind them.",
            ].join("\n")
        ),
        section(
            "Signing in and creating an account (/auth/sign-in, /auth/sign-up)",
            [
                `The sign-in page ("${signIn.title}" — ${signIn.subtitle}) accepts "${signIn.fields.identifier}" with "${signIn.fields.secret}", or "${signIn.actions.google}" and "${signIn.actions.microsoft}".`,
                `"${signIn.actions.forgotPassword}" (/auth/forgot-password) emails a password reset link; ${m.auth.forgotPassword.sent.hint}`,
                `New users choose "${signIn.actions.signUpLink}" (/auth/sign-up): ${signUp.subtitle}. The form asks for first name, last name, email address, phone number, a password of at least 8 characters and its confirmation; middle name and company name are optional. When email confirmation is required, a verification code is emailed and entered on the next page (/auth/verify).`,
                `${pricing.description.includes("14-day") ? "All plans include a 14-day free trial (Pricing page)." : ""}`,
            ]
                .filter(Boolean)
                .join("\n")
        ),
        section(
            "Not published on the website",
            bullets([
                "Support or sales contact details (email address, phone number, chat or contact form).",
                "Company address, team, history, customers or case studies beyond the figures above.",
                "Add-on prices, discounts, contract terms, and legal policies (privacy, terms, cookies).",
                "Any customer's CRM data: companies, exhibitors, contacts, deals, lists or workspaces are only available after signing in.",
            ])
        ),
    ].join("\n\n");
}

/** Built once per server process: the source is static. */
let cached: string | null = null;
export function publicKnowledge(): string {
    return (cached ??= buildPublicKnowledge());
}
