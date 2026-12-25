"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { BlockLoader } from "@/components/q/block-loader";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { Pane, PaneBar, PaneScroll } from "@/components/q/pane";
import { Skeleton } from "@/components/q/skeleton";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { cn } from "@/lib/utils";

// The same numbers and widths for everyone: a skeleton must not say how much a vault holds or how long a name is.
const some = (n: number) => Array.from({ length: n }, (_, i) => i);

function Header({ title, status }: { title: ReactNode; status?: boolean }) {
  return (
    <PageHeader
      title={title}
      status={status ? <Skeleton className="w-28" /> : null}
      actions={<BlockLoader className="my-4" />}
    />
  );
}

/** `head` and `row` repeat the heights of the real table, so the lines stay where they are when it arrives. */
function Table({ bar, head, row, children }: { bar?: boolean; head: string; row: string; children: ReactNode }) {
  return (
    <Pane>
      {bar ? (
        <PaneBar className="max-sm:min-h-26">
          <Skeleton className="w-24" />
        </PaneBar>
      ) : null}
      <PaneScroll>
        <div className={cn("border-line border-b bg-surface", head)} />
        {some(8).map((i) => (
          <div key={i} className={cn("flex items-center gap-6 border-line border-b px-pane last:border-b-0", row)}>
            {children}
          </div>
        ))}
      </PaneScroll>
    </Pane>
  );
}

function ProjectCards() {
  return (
    <Page>
      <Header title="Projects" />
      <div className="mb-5 flex h-control items-start pt-2.5 max-sm:h-25">
        <Skeleton className="w-48" />
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {some(3).map((i) => (
          <ViewfinderFrame key={i} className="flex h-28 flex-col justify-between p-pane">
            <Skeleton className="w-32" />
            <Skeleton className="h-1.5 w-full" />
          </ViewfinderFrame>
        ))}
      </div>
    </Page>
  );
}

function Project({ env, vercel }: { env: boolean; vercel: boolean }) {
  return (
    <Page
      fit
      className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-8 fit:grid fit:grid-rows-[minmax(0,1fr)] xl:grid-cols-[236px_minmax(0,1fr)] xl:gap-10"
    >
      <div className="flex min-w-0 flex-col max-lg:h-10 max-lg:justify-center">
        <div className="flex items-center lg:mb-4 lg:h-9">
          <Skeleton className="w-24" />
        </div>
        <div className="flex h-9 items-center max-lg:hidden">
          <Skeleton className="w-full" />
        </div>
      </div>
      <Page fit>
        <Header title={<Skeleton className="my-2 h-5 w-32" />} status={vercel} />
        <div className="mb-4 flex h-control shrink-0 items-center max-sm:h-11">
          <Skeleton className="w-64" />
        </div>
        <Table
          bar
          head={env ? "h-row max-md:h-8" : "h-row max-sm:h-12"}
          row={env ? "h-row max-md:h-16" : "h-row max-sm:h-13"}
        >
          <Skeleton className="w-40" />
          <Skeleton className="w-28 max-md:hidden" />
          <Skeleton className="ml-auto w-16" />
        </Table>
      </Page>
    </Page>
  );
}

function List({ title, filters }: { title: string; filters?: boolean }) {
  return (
    <Page fit>
      <Header title={title} />
      {filters ? (
        <div className="mb-4 h-21 shrink-0 pt-2.5 max-sm:h-38.5 lg:h-control">
          <Skeleton className="w-64" />
        </div>
      ) : null}
      <Table head="h-9 max-sm:hidden" row="h-15">
        <Skeleton className="w-40" />
        <Skeleton className="w-24 max-md:hidden" />
        <Skeleton className="ml-auto w-16" />
      </Table>
    </Page>
  );
}

const LISTS: Record<string, string> = {
  shared: "Shared keys",
  tokens: "API tokens",
  vercel: "Vercel",
  audit: "Audit log",
};

/** The page being opened, without anything from the vault. Drawn on the server while the API is slow to answer. */
export function PageSkeleton({ vercel }: { vercel: boolean }) {
  const [, project, env] = usePathname().split("/").filter(Boolean);
  const setup = useSearchParams().has("setup");
  const list = project ? LISTS[project] : undefined;
  return (
    <>
      <p role="status" className="sr-only">
        Loading
      </p>
      <div aria-hidden="true" className="contents">
        {list ? (
          <List title={list} filters={project === "audit"} />
        ) : project ? (
          <Project env={env !== undefined} vercel={vercel} />
        ) : setup ? (
          <Header title="Set up hush" />
        ) : (
          <ProjectCards />
        )}
      </div>
    </>
  );
}
