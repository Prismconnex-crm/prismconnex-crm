import { CALENDAR_PROVIDER_META, type CalendarProvider } from "@/lib/integrations/calendar/providers";

export type CalendarSource = CalendarProvider | "prismconnex";
export const CALENDAR_SOURCE_META = {
    ...CALENDAR_PROVIDER_META,
    prismconnex: { label: "PrismConnex Calendar", description: "Shared with everyone in your workspace", accountHint: "Workspace" },
};
export const WORKSPACE_CALENDAR_KEY = "prismconnex/workspace";
