import { resolveTenant } from "@/lib/auth/tenant";
import { requireSupabaseAccessToken } from "@/lib/supabase/access-token";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const accessToken = await requireSupabaseAccessToken();
        const url = process.env.SUPABASE_URL?.trim();
        const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
        if (!url || !anonKey) return jsonOk({ configured: false }, 200, { "Cache-Control": "no-store" });
        return jsonOk({ configured: true, url, anonKey, accessToken }, 200, { "Cache-Control": "no-store, private" });
    } catch (error) {
        return jsonError(error);
    }
}
