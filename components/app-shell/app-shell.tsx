"use client";

import { Suspense, useState } from "react";
import { usePathname } from "next/navigation";
import { AppSidebar } from "./app-sidebar";
import { AppTopbar } from "./app-topbar";
import { SidebarProvider } from "./sidebar-context";
import { AssistantConversationProvider } from "@/components/assistant/assistant-provider";
import { ContactRevealProvider } from "@/components/contact-reveal/reveal-provider";
import { ToasterProvider } from "@/components/ui/toaster";
import { CopilotWidget } from "@/components/ai-copilot/copilot-widget";

/** Identity shown in the topbar, resolved server-side by app/(app)/app/layout.tsx. */
export type AppShellUser = {
  name: string | null;
  email: string | null;
  /**
   * profiles.avatar_url — the same column the Profile page's photo upload
   * writes. Null renders initials. Resolved server-side so the photo is present
   * on first paint instead of popping in after a client fetch.
   */
  avatarUrl: string | null;
};

export function AppShell({
  children,
  user,
}: {
  children: React.ReactNode;
  user?: AppShellUser;
}) {
  const [openMobile, setOpenMobile] = useState(false);
  const pathname = usePathname();
  const isMailbox = /^\/app\/(gmail|outlook)(\/|$)/.test(pathname);

  return (
    <SidebarProvider>
      {/* Lives here, not in a page: an App Router layout persists across
          navigation within its segment, so the conversation survives a
          handoff from Companies to Events without serialization. */}
      <AssistantConversationProvider>
        {/* Masked contact emails: reveal quota + upgrade modal, shared by every page. */}
        <ContactRevealProvider>
        {/* Success/error toasts for every /app page (useToast). */}
        <ToasterProvider>
        <div className="flex h-screen w-full overflow-hidden bg-background">
          <AppSidebar open={openMobile} onClose={() => setOpenMobile(false)} />
          <div className="flex min-w-0 flex-1 flex-col h-screen overflow-hidden transition-all duration-300">
            <AppTopbar onMenuClick={() => setOpenMobile(true)} user={user} />
            <main className={`app-gradient min-h-0 flex-1 p-4 md:p-6 lg:p-8 relative ${isMailbox ? "overflow-y-auto scrollbar-none" : "overflow-y-auto"}`}>
              {children}
            </main>
          </div>
        </div>
        {/* Prism AI Copilot — floating, on every /app page. Suspense because it
            reads useSearchParams (page context for "this company"). */}
        <Suspense fallback={null}>
          <CopilotWidget />
        </Suspense>
        </ToasterProvider>
        </ContactRevealProvider>
      </AssistantConversationProvider>
    </SidebarProvider>
  );
}
