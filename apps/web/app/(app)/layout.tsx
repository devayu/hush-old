import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DegradedBanner } from "@/components/q/degraded-banner";
import { HealthProvider } from "@/components/q/health-provider";
import { PixelField } from "@/components/q/pixel-field";
import { AccountProvider } from "@/components/shell/account";
import { AppHeader } from "@/components/shell/app-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getAuthConfig } from "@/lib/auth-config";
import { getMe } from "@/lib/session";

/**
 * The dashboard shell. A network error or 5xx from `/v1/me` still renders the
 * shell (org "Unavailable", degraded banner); only a 401 goes to /login.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const [result, config] = await Promise.all([getMe(), getAuthConfig()]);
  if (!result.ok && result.reason === "unauthenticated") redirect("/login");
  const me = result.ok ? result.me : null;
  const account = me?.security
    ? {
        name: me.user.name,
        email: me.user.email,
        security: me.security,
        githubEnabled: config.github,
        emailEnabled: config.email,
      }
    : null;
  const initialStatus = result.ok ? null : result.reason === "degraded" ? "degraded" : "down";

  return (
    <HealthProvider initialStatus={initialStatus}>
      <AccountProvider value={account}>
        <TooltipProvider>
          <a
            href="#content"
            className="optical-float sr-only z-50 px-3 py-2 type-body-strong text-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
          >
            Skip to content
          </a>
          <div className="app-shell min-h-dvh bg-background">
            <div className="masthead relative isolate shrink-0">
              <PixelField />
              <AppHeader me={me} vercel={config.vercel} />
            </div>
            <main
              id="content"
              tabIndex={-1}
              className="mx-auto w-full max-w-[1392px] px-4 py-6 outline-none sm:px-8 sm:py-7 lg:px-12"
            >
              <DegradedBanner />
              <div className="workspace w-full">{children}</div>
            </main>
          </div>
        </TooltipProvider>
      </AccountProvider>
    </HealthProvider>
  );
}
