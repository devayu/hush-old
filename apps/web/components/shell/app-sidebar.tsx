"use client";

import type { MeResponse } from "@quickie/shared";
import { FolderIcon, KeyRoundIcon, MenuIcon } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import * as React from "react";
import { PixelHeading } from "@/components/q/pixel-heading";
import { StatusLight, StatusSquare, useStatusCaption } from "@/components/q/status-light";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { UserMenu } from "./user-menu";

type Org = MeResponse["orgs"][number];

function useCurrentOrg(me: MeResponse | null): Org | null {
  const params = useParams<{ org?: string }>();
  if (!me) return null;
  return me.orgs.find((o) => o.slug === params.org) ?? me.orgs[0] ?? null;
}

function useNav(org: Org | null) {
  const pathname = usePathname();
  const href = org ? `/${org.slug}` : "/";
  const tokens = `${org ? `/${org.slug}` : ""}/tokens`;
  // Audit log arrives with its screen.
  return [
    { label: "Projects", href, icon: FolderIcon, active: pathname === href },
    ...(org ? [{ label: "Tokens", href: tokens, icon: KeyRoundIcon, active: pathname === tokens }] : []),
  ];
}

/** Full sidebar body: wordmark, org, nav, pinned footer. Used on desktop and inside the mobile Sheet. */
function SidebarBody({ me, onNavigate }: { me: MeResponse | null; onNavigate?: () => void }) {
  const org = useCurrentOrg(me);
  const nav = useNav(org);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-16 shrink-0 items-center px-4">
        <PixelHeading size={22} as="p">
          quickie
        </PixelHeading>
      </div>
      <div className="flex flex-col border-line border-y px-4 py-3">
        <span className="truncate type-body-strong text-foreground">{org ? org.name : "Unavailable"}</span>
        {org ? <span className="truncate type-mono-sm text-foreground-3">{org.slug}</span> : null}
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1 p-2">
        {nav.map((item) => (
          <Link
            key={item.label}
            href={item.href}
            onClick={onNavigate}
            aria-current={item.active ? "page" : undefined}
            className={cn(
              "flex h-8 items-center gap-2 px-2 type-body-strong max-sm:h-11",
              item.active
                ? "bg-accent-subtle text-accent-text"
                : "text-foreground-2 hover:bg-hover hover:text-foreground",
            )}
          >
            <item.icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="mt-auto flex flex-col gap-2 border-line border-t p-2">
        <div className="px-2 py-1">
          <StatusLight />
        </div>
        <UserMenu user={me?.user ?? null} />
      </div>
    </div>
  );
}

/** 56px icon rail for 768-1023px. */
function SidebarRail({ me }: { me: MeResponse | null }) {
  const org = useCurrentOrg(me);
  const nav = useNav(org);
  const status = useStatusCaption();
  return (
    <div className="flex h-full flex-col items-center">
      <div className="flex h-16 items-center">
        <PixelHeading size={22} as="p" aria-label="quickie">
          q
        </PixelHeading>
      </div>
      <nav aria-label="Main" className="flex flex-col items-center gap-1 border-line border-t py-2">
        {nav.map((item) => (
          <Tooltip key={item.label}>
            <TooltipTrigger asChild>
              <Link
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                aria-label={item.label}
                className={cn(
                  "flex size-10 items-center justify-center",
                  item.active ? "bg-accent-subtle text-accent-text" : "text-foreground-2 hover:bg-hover",
                )}
              >
                <item.icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right">{item.label}</TooltipContent>
          </Tooltip>
        ))}
      </nav>
      <div className="mt-auto flex flex-col items-center gap-2 border-line border-t py-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className="flex size-10 items-center justify-center" aria-label={status.caption}>
              <StatusSquare kind={status.kind} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{status.caption}</TooltipContent>
        </Tooltip>
        <UserMenu user={me?.user ?? null} compact />
      </div>
    </div>
  );
}

/** Desktop sidebar (>=1024), icon rail (768-1023), and the mobile top bar + Sheet (<768). */
export function AppSidebar({ me }: { me: MeResponse | null }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-frame border-r bg-sidebar lg:block">
        <SidebarBody me={me} />
      </aside>
      <aside className="sticky top-0 hidden h-dvh w-14 shrink-0 border-frame border-r bg-sidebar md:block lg:hidden">
        <SidebarRail me={me} />
      </aside>
      <header className="sticky top-0 z-30 flex h-12 items-center gap-3 border-frame border-b bg-sidebar px-4 md:hidden">
        <PixelHeading size={22} as="p" className="flex-1">
          quickie
        </PixelHeading>
        <StatusLight hideCaption />
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Open menu">
              <MenuIcon strokeWidth={1.5} />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-60 bg-sidebar">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SheetDescription className="sr-only">Navigation and account</SheetDescription>
            <SidebarBody me={me} onNavigate={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
      </header>
    </>
  );
}
