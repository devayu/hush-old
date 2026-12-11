import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DegradedBanner } from "@/components/q/degraded-banner";
import { GridCanvas } from "@/components/q/grid-canvas";
import { HealthProvider } from "@/components/q/health-provider";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getMe } from "@/lib/session";

/**
 * The dashboard shell. A network error or 5xx from `/v1/me` still renders the
 * shell (org "Unavailable", degraded banner); only a 401 goes to /login.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const result = await getMe();
  if (!result.ok && result.reason === "unauthenticated") redirect("/login");
  const me = result.ok ? result.me : null;
  const initialStatus = result.ok ? null : result.reason === "degraded" ? "degraded" : "down";

  return (
    <HealthProvider initialStatus={initialStatus}>
      <TooltipProvider>
        <a
          href="#content"
          className="sr-only z-50 bg-elevated px-3 py-2 type-body-strong text-foreground shadow-hard focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <div className="flex min-h-dvh max-md:flex-col">
          <AppSidebar me={me} />
          <GridCanvas id="content" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
            <DegradedBanner />
            <div className="w-full max-w-[calc(1152px+64px)] p-8 max-lg:p-6 max-md:p-4">{children}</div>
          </GridCanvas>
        </div>
      </TooltipProvider>
    </HealthProvider>
  );
}
