"use client";

import { ChevronDownIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { GuardedButton } from "@/components/q/write-guard";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { CreateEnvDialog } from "./create-env-dialog";

export type EnvTab = { slug: string; name: string; position: number };

const MAX_VISIBLE = 5;

const tabClass = (active: boolean) =>
  cn(
    "relative inline-flex h-10 shrink-0 items-center px-3 type-body-strong outline-none",
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
    active
      ? "text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-accent"
      : "text-foreground-2 hover:bg-hover hover:text-foreground",
  );

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * Environment nav (Links, not Radix Tabs): Overview, each env in mono, "+ Environment".
 * Over 5 envs the rest go into a "More" menu; below 640 the row scrolls. 1-9 jump to an env.
 */
export function EnvTabs({
  org,
  project,
  envs,
  active,
}: {
  org: string;
  project: string;
  envs: EnvTab[];
  /** Env slug, or null for Overview. */
  active: string | null;
}) {
  const router = useRouter();
  const [creating, setCreating] = React.useState(false);
  const ordered = React.useMemo(() => [...envs].sort((a, b) => a.position - b.position), [envs]);
  const base = `/${org}/${project}`;

  let visible = ordered.slice(0, MAX_VISIBLE);
  let overflow = ordered.slice(MAX_VISIBLE);
  const activeIdx = active ? ordered.findIndex((e) => e.slug === active) : -1;
  if (activeIdx >= MAX_VISIBLE) {
    // Keep the active env on the bar: it swaps with the last visible tab.
    const act = ordered[activeIdx] as EnvTab;
    visible = [...ordered.slice(0, MAX_VISIBLE - 1), act];
    overflow = ordered.filter((e, i) => i >= MAX_VISIBLE - 1 && e.slug !== act.slug);
  }

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
      if (isTyping(e.target)) return;
      if (document.querySelector("[role=dialog],[role=alertdialog],[role=menu]")) return;
      const env = ordered[Number(e.key) - 1];
      if (!env) return;
      e.preventDefault();
      router.push(`${base}/${env.slug}`);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ordered, base, router]);

  return (
    <>
      <nav aria-label="Environments" className="mb-4 border-line border-b">
        <ul className="flex items-stretch overflow-x-auto">
          <li className="shrink-0">
            <Link href={base} aria-current={active === null ? "page" : undefined} className={tabClass(active === null)}>
              Overview
            </Link>
          </li>
          {visible.map((e, i) => (
            <li key={e.slug} className="shrink-0">
              <Link
                href={`${base}/${e.slug}`}
                aria-current={active === e.slug ? "page" : undefined}
                aria-keyshortcuts={i < 9 ? String(ordered.indexOf(e) + 1) : undefined}
                className={cn(tabClass(active === e.slug), "font-mono")}
              >
                {e.slug}
              </Link>
            </li>
          ))}
          {overflow.length > 0 ? (
            <li className="shrink-0">
              <DropdownMenu>
                <DropdownMenuTrigger className={cn(tabClass(false), "gap-1")}>
                  More <span className="type-mono-sm tabular-nums text-foreground-3">({overflow.length})</span>
                  <ChevronDownIcon className="size-4" strokeWidth={1.5} aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {overflow.map((e) => (
                    <DropdownMenuItem key={e.slug} asChild>
                      <Link href={`${base}/${e.slug}`} className="font-mono">
                        {e.slug}
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ) : null}
          <li className="flex shrink-0 items-center pl-1">
            <GuardedButton variant="ghost" onClick={() => setCreating(true)} aria-haspopup="dialog">
              <PlusIcon strokeWidth={1.5} aria-hidden="true" />
              Environment
            </GuardedButton>
          </li>
        </ul>
      </nav>
      <CreateEnvDialog org={org} project={project} open={creating} onOpenChange={setCreating} />
    </>
  );
}
