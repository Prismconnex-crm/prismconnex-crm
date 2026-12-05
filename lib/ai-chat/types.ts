/** Shared types for the Prism AI Copilot (POST /api/ai-chat). */

export type CopilotRole = "user" | "assistant";
export type CopilotMessage = { role: CopilotRole; content: string };

/** JSON-schema subset both providers accept (lowercase types). */
export type ToolSchema = {
    type: "object" | "string" | "integer" | "number" | "boolean" | "array";
    description?: string;
    properties?: Record<string, ToolSchema>;
    items?: ToolSchema;
    required?: string[];
    enum?: string[];
};

export type ToolDefinition = { name: string; description: string; parameters: ToolSchema };

/** A link the widget renders as a chip under the reply (company profile, event, filtered people). */
export type CopilotLink = { label: string; href: string };

export type ToolExecutor = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export type CopilotReply = {
    reply: string;
    links: CopilotLink[];
    /** Tool names called, for the UI's "searched companies…" trace. */
    tools: string[];
};
