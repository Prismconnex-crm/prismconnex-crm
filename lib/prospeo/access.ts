/**
 * Who may spend Prospeo credits (the People-tab pilot routes and the batch).
 *
 * The ADMIN role is required. That alone is weak here: every new sign-up is
 * made ADMIN of its own auto-provisioned workspace
 * (services/workspace-provisioning.service.ts), and the Prospeo account is
 * shared. So when PROSPEO_ADMIN_EMAILS is set (comma-separated), the user's
 * email must also be on it.
 */
import { ForbiddenError } from "@/lib/http/errors";
import { hasPermission, Role } from "@/lib/rbac/authorize";

export function prospeoAdminEmails(env: string | undefined = process.env.PROSPEO_ADMIN_EMAILS): Set<string> | null {
  const emails = (env ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return emails.length ? new Set(emails) : null;
}

/** Throws ForbiddenError unless the user is an ADMIN (and on the allow-list, when one is set). */
export function assertProspeoAdmin(user: { email: string; role: string }, allowList = prospeoAdminEmails()): void {
  if (!hasPermission(user.role, Role.ADMIN)) {
    throw new ForbiddenError("Prospeo is limited to ADMIN users.");
  }
  if (allowList && !allowList.has(user.email.trim().toLowerCase())) {
    throw new ForbiddenError("This account is not allowed to use Prospeo (PROSPEO_ADMIN_EMAILS).");
  }
}
