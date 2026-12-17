import { Suspense } from "react";
import { CopilotWidget } from "@/components/ai-copilot/copilot-widget";
import { PublicFooter } from "@/components/layout/public-footer";
import { PublicNavbar } from "@/components/layout/public-navbar";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-gradient min-h-screen bg-background">
      <PublicNavbar />
      <main>{children}</main>
      <PublicFooter />
      {/* Room below the footer on phones, so its last links can scroll clear of the floating Copilot button. */}
      <div aria-hidden className="h-24 sm:hidden" />
      {/* Prism AI Copilot: website assistant for visitors, CRM Copilot once signed in (decided server-side). */}
      <Suspense fallback={null}>
        <CopilotWidget surface="public" />
      </Suspense>
    </div>
  );
}
