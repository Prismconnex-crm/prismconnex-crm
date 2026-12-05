import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /api/notifications/realtime-token is the only route that sends a Supabase
 * key to the browser. It must send the public anon/publishable key and nothing
 * else — never a service_role JWT or an `sb_secret_` key, even when one has
 * been pasted into SUPABASE_ANON_KEY by mistake.
 */

vi.mock("@/lib/auth/tenant", () => ({
    resolveTenant: vi.fn(async () => ({ userId: "u1", email: "a@b.c", workspaceId: "w1", role: "ADMIN" })),
}));
vi.mock("@/lib/supabase/access-token", () => ({
    requireSupabaseAccessToken: vi.fn(async () => "user-access-token"),
}));

const URL_ = "https://test-project.supabase.co";

function jwt(role: string) {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    return `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ iss: "supabase", role })}.sig`;
}

async function callRoute() {
    const { GET } = await import("@/app/api/notifications/realtime-token/route");
    const response = await GET();
    return { status: response.status, body: await response.json() };
}

describe("GET /api/notifications/realtime-token", () => {
    beforeEach(() => {
        vi.stubEnv("SUPABASE_URL", URL_);
        vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_server_only");
        vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it("returns the anon key, never the server secret key", async () => {
        const anon = jwt("anon");
        vi.stubEnv("SUPABASE_ANON_KEY", anon);
        const { status, body } = await callRoute();
        expect(status).toBe(200);
        expect(body).toMatchObject({ configured: true, url: URL_, anonKey: anon, accessToken: "user-access-token" });
        expect(JSON.stringify(body)).not.toContain("sb_secret_");
    });

    it("accepts an opaque publishable key", async () => {
        vi.stubEnv("SUPABASE_ANON_KEY", "sb_publishable_abc");
        const { body } = await callRoute();
        expect(body).toMatchObject({ configured: true, anonKey: "sb_publishable_abc" });
    });

    it.each([
        ["a service_role JWT", jwt("service_role")],
        ["an sb_secret_ key", "sb_secret_leaked"],
    ])("refuses to send %s stored in SUPABASE_ANON_KEY", async (_label, key) => {
        vi.stubEnv("SUPABASE_ANON_KEY", key);
        const { status, body } = await callRoute();
        expect(status).toBe(200);
        expect(body).toEqual({ configured: false });
        expect(JSON.stringify(body)).not.toContain(key);
    });
});
