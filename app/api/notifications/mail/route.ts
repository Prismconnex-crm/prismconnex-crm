import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError } from "@/lib/http/response";
import { NewMailService } from "@/services/new-mail.service";
import { z } from 'zod';
import { validateBody } from '@/lib/http/validate';

export const dynamic = "force-dynamic";
export async function GET() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return Response.json(await NewMailService.snapshot(tenant), { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) { return jsonError(error); }
}
export async function POST(request: Request) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const input = validateBody(z.object({ provider: z.enum(['gmail', 'outlook', 'microsoft365']), ids: z.array(z.string().min(1).max(2048)).min(1).max(25) }), await request.json());
        return Response.json(await NewMailService.record(tenant, input.provider, input.ids), { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (error) { return jsonError(error); }
}
