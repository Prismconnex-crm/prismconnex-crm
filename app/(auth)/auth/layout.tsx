import { Suspense } from "react";
import { CopilotWidget } from "@/components/ai-copilot/copilot-widget";

/**
 * Sign-in, sign-up, verify and password pages: the same Prism AI Copilot as the
 * public website (guest mode — the server decides from the verified session).
 */
export default function AuthPagesLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      {/* Room below the last form control on phones, so it can scroll clear of the floating button. */}
      <div aria-hidden className="h-24 sm:hidden" />
      <Suspense fallback={null}>
        <CopilotWidget surface="public" />
      </Suspense>
    </>
  );
}
