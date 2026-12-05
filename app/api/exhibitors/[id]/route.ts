import { NextResponse } from "next/server";
import { getSessionPayload } from "@/lib/auth/session";
import { revealViewer } from "@/lib/contact-reveal/viewer";
import { loadExhibitorProfile } from "@/lib/exhibitors/profile";

export const dynamic = "force-dynamic";

/**
 * One exhibitor, plus the DiscoveryCompany row that is the same organisation.
 * The loading, matching and per-viewer email masking live in
 * lib/exhibitors/profile.ts so the AI Copilot reads profiles the same way.
 *
 * Signed-in users only: the record carries the directory's named contact.
 */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    if (!(await getSessionPayload())) {
      return NextResponse.json({ error: "Sign in to view exhibitors." }, { status: 401 });
    }

    const profile = await loadExhibitorProfile(params.id, await revealViewer());
    if (!profile) {
      return NextResponse.json({ error: "Exhibitor not found" }, { status: 404 });
    }
    return NextResponse.json(profile);
  } catch (error) {
    console.error("Failed to fetch exhibitor profile:", error);
    return NextResponse.json({ error: "Failed to fetch exhibitor profile" }, { status: 500 });
  }
}
