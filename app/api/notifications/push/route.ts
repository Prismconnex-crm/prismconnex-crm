import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { encryptSecret } from "@/lib/integrations/token-crypto";
import { UnauthorizedError, BadRequestError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { PushSubscriptionSchema } from "@/models/notification";
import { NotificationRepository } from "@/repositories/notification.repository";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        if (!(await resolveTenant())) throw new UnauthorizedError();
        const key = process.env.VAPID_PUBLIC_KEY?.trim();
        if (!key) throw new BadRequestError("Browser notifications are not configured on this server.");
        return jsonOk({ publicKey: key });
    } catch (error) { return jsonError(error); }
}

export async function POST(request: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const body = await request.json().catch(() => null);
        const parsed = PushSubscriptionSchema.safeParse(body);
        if (!parsed.success) throw new BadRequestError("Invalid browser push subscription.");
        const key = process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim();
        if (!key) throw new BadRequestError("Push subscription encryption is not configured.");
        await NotificationRepository.savePushSubscription({
            workspaceId: tenant.workspaceId, userId: tenant.userId,
            endpoint: parsed.data.endpoint,
            p256dhEnc: encryptSecret(parsed.data.keys.p256dh, key), authEnc: encryptSecret(parsed.data.keys.auth, key),
            expiresAt: parsed.data.expirationTime ? new Date(parsed.data.expirationTime) : null,
        });
        return jsonOk({ saved: true }, 201);
    } catch (error) { return jsonError(error); }
}

export async function DELETE(request: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const body = await request.json().catch(() => null);
        const endpoint = body && typeof body === "object" && "endpoint" in body && typeof body.endpoint === "string" ? body.endpoint : "";
        if (!endpoint) throw new BadRequestError("Subscription endpoint is required.");
        await NotificationRepository.deletePushSubscription(tenant.workspaceId, tenant.userId, endpoint);
        return jsonOk({ removed: true });
    } catch (error) { return jsonError(error); }
}
