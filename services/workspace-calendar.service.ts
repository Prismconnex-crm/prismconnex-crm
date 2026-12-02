import { randomUUID } from "node:crypto";
import type { TenantContext } from "@/lib/auth/tenant";
import { authorize, Role } from "@/lib/rbac/authorize";
import { BadRequestError, NotFoundError } from "@/lib/http/errors";
import { validateBody } from "@/lib/http/validate";
import { CalendarEventInputSchema, CalendarEventPatchSchema, type CalendarEventDTO } from "@/models/calendar-integration";
import { WorkspaceCalendarRepository as repository } from "@/repositories/workspace-calendar.repository";

export class WorkspaceCalendarService {
    static list(tenant: TenantContext, from: string, to: string) {
        return repository.list(tenant.workspaceId, from, to);
    }

    static async create(tenant: TenantContext, raw: unknown) {
        authorize(tenant, Role.SALES_REP);
        const input = validateBody(CalendarEventInputSchema, raw);
        if (input.addMeetLink) throw new BadRequestError("Choose Google Calendar to create a Meet link.");
        const event: CalendarEventDTO = {
            id: randomUUID(), calendarId: "workspace", title: input.title,
            description: input.description ?? null, location: input.location ?? null,
            start: input.start, end: input.end, allDay: input.start.length === 10,
            organizerEmail: tenant.email,
            attendees: (input.attendees ?? []).map((email) => ({ email, name: null, response: null })),
            timeZone: input.timeZone ?? null, webLink: null, meetingUrl: null,
        };
        return repository.create(tenant.workspaceId, event);
    }

    static async update(tenant: TenantContext, id: string, raw: unknown) {
        authorize(tenant, Role.SALES_REP);
        const { attendees, addMeetLink, ...fields } = validateBody(CalendarEventPatchSchema, raw);
        if (addMeetLink) throw new BadRequestError("Choose Google Calendar to create a Meet link.");
        const changes: Partial<CalendarEventDTO> = { ...fields };
        if (fields.start) changes.allDay = fields.start.length === 10;
        if (attendees) changes.attendees = attendees.map((email) => ({ email, name: null, response: null }));
        const event = await repository.patch(tenant.workspaceId, id, changes);
        if (!event) throw new NotFoundError("Event not found in this workspace.");
        return event;
    }

    static async delete(tenant: TenantContext, id: string) {
        authorize(tenant, Role.SALES_REP);
        if (!await repository.delete(tenant.workspaceId, id)) throw new NotFoundError("Event not found in this workspace.");
    }
}
