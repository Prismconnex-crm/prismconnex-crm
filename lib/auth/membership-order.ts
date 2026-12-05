import type { Prisma } from "@prisma/client";

/**
 * The order that decides a user's default workspace: the one they joined
 * first, with the row id as a tiebreak for memberships created in the same
 * millisecond (e.g. one onboarding transaction).
 *
 * Without an explicit order Postgres returns memberships in whatever order the
 * plan produces, which can change between queries. For a user in two
 * workspaces that silently swapped the tenant every request resolves to —
 * and with it every workspace-scoped thing: leads, credits, unlocked contact
 * emails. Anything else that picks "the user's workspace" from a membership
 * list must use this same order, or it can disagree with resolveTenant().
 */
export const DEFAULT_MEMBERSHIP_ORDER = [{ createdAt: "asc" }, { id: "asc" }] as const satisfies Prisma.MembershipOrderByWithRelationInput[];

// Kept free of runtime imports (type-only Prisma) so routes that load Prisma
// lazily, like /api/auth/me, can use it without pulling in a client.
