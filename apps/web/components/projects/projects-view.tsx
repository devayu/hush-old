"use client";

import type { ProjectListItem } from "@hush/shared";
import { PlusIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { EmptyState } from "@/components/q/empty-state";
import { EnvStrip } from "@/components/q/env-strip";
import { Mark } from "@/components/q/mark";
import { PageHeader } from "@/components/q/page-header";
import { RelativeTime } from "@/components/q/relative-time";
import { useTruncationTooltip } from "@/components/q/truncated-text";
import { useShortcut } from "@/components/q/use-shortcut";
import { GuardedButton, useWritesBlocked } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { envSummary, filterProjects, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CreateProjectPanel } from "./create-project-panel";

const PAGE = 50;
const FILTER_THRESHOLD = 8;

type Org = { slug: string; name: string };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function Summary({ project }: { project: ProjectListItem }) {
  const s = envSummary(project);
  if (s.kind !== "behind") return <span className="type-mono-sm text-foreground-3">{s.text}</span>;
  return (
    <span className="type-mono-sm text-foreground-2 tabular-nums">
      <span aria-hidden="true">
        {s.env} −{s.missing}
      </span>
      <span className="sr-only">
        {s.env} is missing {plural(s.missing, "key", "keys")}
      </span>
    </span>
  );
}

function MissingCell({ count }: { count: number }) {
  if (count === 0) return <span className="type-body tabular-nums text-foreground-3">0</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <Mark kind="hollow-warning" />
      <span className="type-body tabular-nums text-warning-text">{count}</span>
    </span>
  );
}

function ProjectRow({
  org,
  project,
  index,
  className,
}: {
  org: string;
  project: ProjectListItem;
  /** Stagger slot for the first-mount enter (`--i`). */
  index: number;
  className?: string;
}) {
  const href = `/${org}/${project.slug}`;
  const name = useTruncationTooltip<HTMLSpanElement>();
  return (
    <TableRow className={cn("relative h-12 max-md:h-14", className)} style={{ "--i": index } as React.CSSProperties}>
      <TableCell className="max-w-0 py-1">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col">
            {/* The stretched link makes the whole row the target; it carries the full-name tooltip when cut off. */}
            <Tooltip open={name.open} onOpenChange={name.onOpenChange}>
              <TooltipTrigger asChild>
                <Link
                  href={href}
                  className="min-w-0 type-body-strong text-foreground outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                >
                  <span ref={name.ref} className="block truncate">
                    {project.name}
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent align="start" className="max-w-96 break-words">
                {project.name}
              </TooltipContent>
            </Tooltip>
            <span className="truncate type-mono-sm text-foreground-3 max-md:hidden">{project.slug}</span>
            <span className="truncate type-caption tabular-nums text-foreground-3 md:hidden" suppressHydrationWarning>
              {plural(project.secretCount, "key", "keys")} · {project.missingCount} missing ·{" "}
              {relativeTime(project.updatedAt)}
            </span>
          </div>
          <EnvStrip envs={project.envs} className="md:hidden" />
        </div>
      </TableCell>
      <TableCell className="max-md:hidden">
        <span className="flex items-center gap-3">
          <EnvStrip envs={project.envs} />
          <Summary project={project} />
        </span>
      </TableCell>
      <TableCell className="text-right type-body tabular-nums max-md:hidden">{project.secretCount}</TableCell>
      <TableCell className="max-md:hidden">
        <MissingCell count={project.missingCount} />
      </TableCell>
      <TableCell className="max-md:hidden">
        <RelativeTime iso={project.updatedAt} />
      </TableCell>
    </TableRow>
  );
}

/** `/[org]`: the projects table with inline create, filter (over 8 projects) and client paging. */
export function ProjectsView({ org, projects }: { org: Org; projects: ProjectListItem[] }) {
  const [creating, setCreating] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);
  // Rows from this index on were appended by "Show more" and fade in; filtering clears it (filter is instant).
  const [appendedFrom, setAppendedFrom] = React.useState<number | null>(null);
  // The row stagger plays on first mount only (8 rows x 24ms + 160ms, done well inside 400ms).
  const [entering, setEntering] = React.useState(true);
  const filterRef = React.useRef<HTMLInputElement>(null);
  const newButtonRef = React.useRef<HTMLButtonElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const blocked = useWritesBlocked();

  const showFilter = projects.length > FILTER_THRESHOLD;
  const filtered = React.useMemo(() => filterProjects(projects, query), [projects, query]);
  const visible = filtered.slice(0, limit);
  const left = filtered.length - visible.length;

  function openCreate(opener: HTMLElement | null) {
    if (blocked) return;
    openerRef.current = opener ?? newButtonRef.current;
    setCreating(true);
  }

  function closeCreate() {
    setCreating(false);
    const target = openerRef.current?.isConnected ? openerRef.current : newButtonRef.current;
    requestAnimationFrame(() => target?.focus());
  }

  React.useEffect(() => {
    const t = setTimeout(() => setEntering(false), 400);
    return () => clearTimeout(t);
  }, []);

  useShortcut("n", () => openCreate(newButtonRef.current), !creating);
  useShortcut("/", () => filterRef.current?.focus(), showFilter);

  return (
    <div className="q-enter">
      <PageHeader
        title="Projects"
        actions={
          <GuardedButton
            ref={newButtonRef}
            variant="primary"
            onClick={(e) => openCreate(e.currentTarget)}
            aria-expanded={creating}
            aria-keyshortcuts="n"
          >
            <PlusIcon strokeWidth={1.5} aria-hidden="true" />
            New project
          </GuardedButton>
        }
      />

      {creating ? <CreateProjectPanel org={org.slug} onClose={closeCreate} /> : null}

      {projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          body="A project holds the secrets for one app, split into dev, staging and prod."
          action={
            <GuardedButton variant="primary" onClick={(e) => openCreate(e.currentTarget)}>
              Create project
            </GuardedButton>
          }
          caption={
            <>
              Then run <code className="type-mono-sm text-foreground-2">hush init</code> in the repo.
            </>
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {showFilter ? (
            <Input
              ref={filterRef}
              type="search"
              placeholder="Filter projects"
              aria-label="Filter projects"
              aria-keyshortcuts="/"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
                setAppendedFrom(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  setQuery("");
                  setAppendedFrom(null);
                }
              }}
              className="w-64 max-sm:w-full"
            />
          ) : null}

          {filtered.length === 0 ? (
            <section className="prism-panel flex flex-col items-start gap-4 border border-line p-8 max-sm:p-4">
              <p className="type-body text-foreground-2" role="status">
                No projects match “{query.trim()}”.
              </p>
              <Button
                variant="ghost"
                onClick={() => {
                  setQuery("");
                  setAppendedFrom(null);
                  filterRef.current?.focus();
                }}
              >
                Clear filter
              </Button>
            </section>
          ) : (
            <div className="prism-panel border border-line">
              <Table>
                <TableCaption>Projects in {org.name}</TableCaption>
                <TableHeader>
                  <TableRow className="bg-transparent hover:bg-transparent max-sm:h-10">
                    <TableHead scope="col">Name</TableHead>
                    <TableHead scope="col" className="max-md:hidden">
                      Environments
                    </TableHead>
                    <TableHead scope="col" className="w-20 text-right max-md:hidden">
                      Keys
                    </TableHead>
                    <TableHead scope="col" className="w-24 max-md:hidden">
                      Missing
                    </TableHead>
                    <TableHead scope="col" className="w-28 max-md:hidden">
                      Updated
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className={entering ? "q-stagger" : undefined}>
                  {visible.map((p, i) => (
                    <ProjectRow
                      key={p.id}
                      org={org.slug}
                      project={p}
                      index={i}
                      className={appendedFrom !== null && i >= appendedFrom ? "q-appear" : undefined}
                    />
                  ))}
                </TableBody>
              </Table>
              {left > 0 ? (
                <Button
                  variant="secondary"
                  className={cn("w-full border-x-0 border-b-0 border-t-line")}
                  onClick={() => {
                    setAppendedFrom(limit);
                    setLimit((n) => n + PAGE);
                  }}
                >
                  Show {Math.min(PAGE, left)} more <span className="tabular-nums">({left} left)</span>
                </Button>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
