import { setTimeout } from "node:timers/promises";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DegradedBanner } from "@/components/q/degraded-banner";
import { HealthProvider } from "@/components/q/health-provider";
import { PixelField } from "@/components/q/pixel-field";
import { Wordmark } from "@/components/q/wordmark";
import { AccountProvider } from "@/components/shell/account";
import { AppHeader, HEADER_ROW } from "@/components/shell/app-header";
import { FirstLoad } from "@/components/shell/first-load";
import { PageSkeleton } from "@/components/shell/page-skeleton";
import { ReturnPoint } from "@/components/shell/return-point";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getAuthConfig } from "@/lib/auth-config";
import { getMe, pageReads } from "@/lib/session";

/** How long a first page may take before the skeleton shows. */
const GRACE_MS = 400;

const WORKSPACE = "mx-auto w-full max-w-[1392px] px-4 py-6 outline-none sm:px-8 sm:py-7 lg:px-12";

/** The same masthead and margins as `Shell`, with nothing in it that needs the API. */
function ShellSkeleton({ vercel }: { vercel: boolean }) {
  return (
    <div className="app-shell min-h-dvh bg-background">
      <div className="masthead relative isolate shrink-0">
        <PixelField />
        <div className={HEADER_ROW}>
          <span className="flex h-11 items-center leading-none">
            <Wordmark />
          </span>
          <span className="order-last h-11 w-full md:h-15 md:w-0" />
        </div>
      </div>
      <main className={WORKSPACE}>
        <div className="workspace w-full">
          <PageSkeleton vercel={vercel} />
        </div>
      </main>
    </div>
  );
}

/** Waits for what the page reads, but not longer than `GRACE_MS`. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const grace = new AbortController();
  const late = setTimeout(GRACE_MS, true, { signal: grace.signal }).catch(() => true);
  const reads = Promise.allSettled([getMe(), getAuthConfig()]).then(() => Promise.allSettled(pageReads()));
  const slow = await Promise.race([reads.then(() => false), late]);
  const config = await Promise.race([getAuthConfig(), late.then(() => null)]);
  grace.abort();
  return (
    <FirstLoad slow={slow} fallback={<ShellSkeleton vercel={config?.vercel ?? false} />}>
      <Shell>{children}</Shell>
    </FirstLoad>
  );
}

/**
 * The dashboard shell. A network error or 5xx from `/v1/me` still renders the
 * shell (org "Unavailable", degraded banner); only a 401 goes to /login.
 */
async function Shell({ children }: { children: ReactNode }) {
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
          <ReturnPoint />
          <div className="app-shell min-h-dvh bg-background">
            <div className="masthead relative isolate shrink-0">
              <PixelField />
              <AppHeader me={me} vercel={config.vercel} />
            </div>
            <main id="content" tabIndex={-1} className={WORKSPACE}>
              <DegradedBanner />
              <div className="workspace w-full">{children}</div>
            </main>
          </div>
        </TooltipProvider>
      </AccountProvider>
    </HealthProvider>
  );
}
