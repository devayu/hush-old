"use client";

import type { MeResponse } from "@hush/shared";
import { useParams, usePathname } from "next/navigation";
import { useRef } from "react";
import { StatusLight } from "@/components/q/status-light";
import { ThemeTogglePill } from "@/components/q/theme-toggle-pill";
import { useSlidingIndicator } from "@/components/q/use-sliding-indicator";
import { Wordmark } from "@/components/q/wordmark";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { UserMenu } from "./user-menu";

export function AppHeader({ me, vercel }: { me: MeResponse | null; vercel: boolean }) {
  const params = useParams<{ org?: string }>();
  const org = me?.orgs.find((o) => o.slug === params.org) ?? me?.orgs[0];
  const base = org ? `/${org.slug}` : "/";
  const pathname = usePathname();
  const nav = [
    { label: "Projects", href: base },
    { label: "Tokens", href: `${base}/tokens` },
    ...(vercel ? [{ label: "Vercel", href: `${base}/vercel` }] : []),
    { label: "Audit log", href: `${base}/audit` },
  ];
  const active = nav.find((n) => pathname === n.href)?.href ?? base;
  const navRef = useRef<HTMLElement>(null);
  useSlidingIndicator("main-nav", navRef, '[aria-current="page"]', active);
  return (
    <header className="relative mx-auto flex max-w-[1392px] flex-wrap items-center justify-between gap-y-2 px-4 pt-3 sm:px-8 md:flex-nowrap md:gap-6 lg:gap-10 md:pt-0 lg:px-12">
      <div className="flex min-w-0 items-center gap-4">
        <WorkspaceLink href={base} aria-label="hush projects" className="relative leading-none">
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
          ({ href, label }) =>
            (org || href === base) && (
              <WorkspaceLink
                key={href}
                href={href}
                aria-current={active === href ? "page" : undefined}
                className="q-tab relative flex h-11 flex-1 items-center justify-center px-2 type-body-strong whitespace-nowrap max-[365px]:px-1 max-[365px]:text-xs md:h-[68px] md:flex-none md:px-5"
              >
                {label}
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
