import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/lib/http/response";
import { UnauthorizedError } from "@/lib/http/errors";
import { NotificationDeliveryService } from "@/services/notification-delivery.service";

export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
    const secret = process.env.CRON_SECRET?.trim();
    const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!secret || !supplied) return false;
    const expectedBuffer = Buffer.from(secret), suppliedBuffer = Buffer.from(supplied);
    return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

export async function POST(request: NextRequest) {
    try {
        if (!authorized(request)) throw new UnauthorizedError();
        return jsonOk(await NotificationDeliveryService.dispatch());
    } catch (error) { return jsonError(error); }
}
