"use client";

import type { MeResponse } from "@hush/shared";
import { useParams, usePathname } from "next/navigation";
import { startTransition, useOptimistic, useRef } from "react";
import { StatusLight } from "@/components/q/status-light";
import { ThemeTogglePill } from "@/components/q/theme-toggle-pill";
import { useSlidingIndicator } from "@/components/q/use-sliding-indicator";
import { Wordmark } from "@/components/q/wordmark";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { UserMenu } from "./user-menu";

/** Shared with the skeleton, so the masthead keeps its height. */
export const HEADER_ROW =
  "relative mx-auto flex max-w-[1392px] flex-wrap items-center justify-between gap-y-2 px-4 pt-3 sm:px-8 md:flex-nowrap md:gap-6 lg:gap-10 md:pt-0 lg:px-12";

export function AppHeader({ me, vercel }: { me: MeResponse | null; vercel: boolean }) {
  const params = useParams<{ org?: string }>();
  const org = me?.orgs.find((o) => o.slug === params.org) ?? me?.orgs[0];
  const base = org ? `/${org.slug}` : "/";
  const pathname = usePathname();
  const nav: { label: string; short?: string; href: string }[] = [
    { label: "Projects", href: base },
    { label: "Shared keys", short: "Shared", href: `${base}/shared` },
    { label: "Tokens", href: `${base}/tokens` },
    ...(vercel ? [{ label: "Vercel", href: `${base}/vercel` }] : []),
    { label: "Audit log", href: `${base}/audit` },
  ];
  const active = nav.find((n) => pathname === n.href)?.href ?? base;
  // The line goes to the tab that was pressed at once. `aria-current` waits for the page.
  const [shown, setShown] = useOptimistic(active);
  const show = (href: string) => () => startTransition(() => setShown(href));
  const navRef = useRef<HTMLElement>(null);
  useSlidingIndicator("main-nav", navRef, "[data-shown]", shown);
  return (
    <header className={HEADER_ROW}>
      <div className="flex min-w-0 items-center gap-4">
        <WorkspaceLink href={base} onNavigate={show(base)} aria-label="hush projects" className="relative leading-none">
          <Wordmark />
        </WorkspaceLink>
        <span className="hidden truncate border-l border-white/35 pl-4 type-body text-white/90 lg:block">
          {org?.name ?? "Unavailable"}
        </span>
      </div>
      <nav
        ref={navRef}
        aria-label="Main"
        className="relative order-last flex w-full gap-1 md:order-none md:mr-auto md:w-auto"
      >
        <span aria-hidden="true" className="q-glide-indicator" />
        {nav.map(
          ({ href, label, short }) =>
            (org || href === base) && (
              <WorkspaceLink
                key={href}
                href={href}
                onNavigate={show(href)}
                aria-current={active === href ? "page" : undefined}
                data-shown={shown === href || undefined}
                className="q-tab relative flex h-11 flex-1 items-center justify-center px-2 type-body-strong whitespace-nowrap max-[365px]:px-1 max-[365px]:text-xs md:h-15 md:flex-none md:px-5"
              >
                {short ? (
                  <>
                    <span className="max-md:hidden">{label}</span>
                    <span className="md:hidden">{short}</span>
                  </>
                ) : (
                  label
                )}
              </WorkspaceLink>
            ),
        )}
      </nav>
      <div className="flex items-center justify-self-end gap-2">
        <StatusLight className="mr-3 max-lg:hidden" />
        <ThemeTogglePill compact />
        <UserMenu />
      </div>
    </header>
  );
}
