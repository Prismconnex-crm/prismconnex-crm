import { resolveTenant } from "@/lib/auth/tenant";
import { requireSupabaseAccessToken } from "@/lib/supabase/access-token";
import { readSupabaseConfig } from "@/lib/supabase/config";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";

export const dynamic = "force-dynamic";

/**
 * Hands the browser what it needs to open a Realtime socket: the project URL,
 * the PUBLIC anon/publishable key and the user's own access token.
 *
 * This is the only place a Supabase key leaves the server, so the key goes
 * through readSupabaseConfig, which rejects a service_role JWT or an
 * `sb_secret_` key stored in SUPABASE_ANON_KEY. A misconfigured key makes the
 * browser fall back to polling; it is never sent. SUPABASE_SECRET_KEY /
 * SUPABASE_SERVICE_ROLE_KEY are not read here at all.
 */
export async function GET() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const supabase = readSupabaseConfig();
        if (!supabase.ok) {
            console.error(`[notifications] Realtime disabled:\n  - ${supabase.problems.join("\n  - ")}`);
            return jsonOk({ configured: false }, 200, { "Cache-Control": "no-store" });
        }
        const accessToken = await requireSupabaseAccessToken();
        const { url, anonKey } = supabase.config;
        return jsonOk({ configured: true, url, anonKey, accessToken }, 200, { "Cache-Control": "no-store, private" });
    } catch (error) {
        return jsonError(error);
    }
}
