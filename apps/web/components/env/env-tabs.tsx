"use client";

import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useSlidingIndicator } from "@/components/q/use-sliding-indicator";
import { WorkspaceLink } from "@/components/q/workspace-link";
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
    "q-tab relative z-10 inline-flex h-control shrink-0 items-center max-sm:w-full max-sm:justify-center px-3.5 max-sm:px-2 max-[365px]:px-1 max-[365px]:text-xs type-body-strong outline-none transition-colors duration-150 max-sm:h-11",
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
    active ? "text-accent-text" : "text-foreground-2 hover:bg-hover hover:text-foreground",
  );

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * Architectural environment nav bar with a physically gliding active plate that tracks
 * seamlessly across route transitions (Overview <-> env slugs). 1-9 jump to an env.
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
  const addEnvRef = React.useRef<HTMLButtonElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const ordered = React.useMemo(() => [...envs].sort((a, b) => a.position - b.position), [envs]);
  const base = `/${org}/${project}`;

  let visible = ordered.slice(0, MAX_VISIBLE);
  let overflow = ordered.slice(MAX_VISIBLE);
  const activeIdx = active ? ordered.findIndex((e) => e.slug === active) : -1;
  if (activeIdx >= MAX_VISIBLE) {
    const act = ordered[activeIdx] as EnvTab;
    visible = [...ordered.slice(0, MAX_VISIBLE - 1), act];
    overflow = ordered.filter((e, i) => i >= MAX_VISIBLE - 1 && e.slug !== act.slug);
  }

  useSlidingIndicator(`env-tabs:${org}/${project}`, listRef, '[aria-current="page"]', active ?? "__overview__");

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
      <nav aria-label="Environments" className="w-fit max-w-full max-sm:w-full">
        <ul ref={listRef} className="relative flex items-center gap-0.5 overflow-x-auto">
          <li aria-hidden="true" className="q-glide-indicator" />
          <li className="shrink-0 max-sm:grow">
            <WorkspaceLink
              href={base}
              aria-current={active === null ? "page" : undefined}
              className={tabClass(active === null)}
            >
              Overview
            </WorkspaceLink>
          </li>
          {visible.map((e, i) => (
            <li key={e.slug} className="shrink-0 max-sm:grow">
              <WorkspaceLink
                href={`${base}/${e.slug}`}
                aria-current={active === e.slug ? "page" : undefined}
                aria-keyshortcuts={i < 9 ? String(ordered.indexOf(e) + 1) : undefined}
                className={tabClass(active === e.slug)}
              >
                {active === e.slug ? (
                  <React.ViewTransition name={`environment-${project}_${e.slug}`} default="none" share="hush-move">
                    <span>{e.slug}</span>
                  </React.ViewTransition>
                ) : (
                  e.slug
                )}
              </WorkspaceLink>
            </li>
          ))}
          {overflow.length > 0 ? (
            <li className="shrink-0 max-sm:grow">
              <DropdownMenu>
                <DropdownMenuTrigger className={cn(tabClass(false), "gap-1")}>
                  More <span className="type-caption tabular-nums text-foreground-3">({overflow.length})</span>
                  <ChevronDownIcon className="size-4" strokeWidth={1.5} aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {overflow.map((e) => (
                    <DropdownMenuItem key={e.slug} asChild>
                      <WorkspaceLink href={`${base}/${e.slug}`}>{e.slug}</WorkspaceLink>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ) : null}
          <li className="relative z-10 flex shrink-0 items-center border-line border-l pl-1 ml-1">
            <GuardedButton ref={addEnvRef} variant="ghost" onClick={() => setCreating(true)} aria-haspopup="dialog">
              <PlusIcon strokeWidth={1.5} aria-hidden="true" />
              <span className="max-sm:sr-only">Environment</span>
            </GuardedButton>
          </li>
        </ul>
      </nav>
      <CreateEnvDialog
        org={org}
        project={project}
        open={creating}
        onOpenChange={setCreating}
        returnFocusTo={addEnvRef}
      />
    </>
  );
}
