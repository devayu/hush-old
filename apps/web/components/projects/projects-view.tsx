"use client";

import type { ProjectListItem } from "@hush/shared";
import { ArrowUpRightIcon, PlusIcon, SearchIcon } from "lucide-react";
import * as React from "react";
import { EmptyState } from "@/components/q/empty-state";
import { EnvStrip } from "@/components/q/env-strip";
import { PageHeader } from "@/components/q/page-header";
import { RelativeTime } from "@/components/q/relative-time";
import { TruncatedText } from "@/components/q/truncated-text";
import { useShortcut } from "@/components/q/use-shortcut";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { GuardedButton, useWritesBlocked } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { envSummary, filterProjects } from "@/lib/format";
import { CreateProjectPanel } from "./create-project-panel";

const PAGE = 50;

type Org = { slug: string; name: string };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function ProjectCard({ org, project }: { org: string; project: ProjectListItem }) {
  const summary = envSummary(project);
  const href = `/${org}/${project.slug}`;
  return (
    <ViewfinderFrame
      as="article"
      className="flex group/card min-w-0 flex-col px-5 pt-5 pb-4 sm:px-6 md:only:col-span-full md:only:grid md:only:grid-cols-[1fr_1.4fr] md:only:gap-x-12 md:only:px-9 md:only:py-8 md:only:gap-y-4"
    >
      <WorkspaceLink
        href={href}
        className="project-link group flex min-w-0 items-center gap-4 outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
      >
        <svg aria-hidden="true" viewBox="0 0 32 28" shapeRendering="crispEdges" className="w-10 shrink-0 text-primary">
          <path fill="currentColor" d="M1 2h11v1h2v2h16v2h1v18H1z" />
          <path fill="var(--plate)" d="M3 7h25v10H3z" />
          <path fill="var(--primary-foreground)" d="M4 8h23v10H4z" />
          <g className="folder-front">
            <path fill="currentColor" d="M1 10h30v15H1z" />
            <path fill="var(--primary-foreground)" d="M13 15h1v-2h1v-1h3v1h1v2h1v6h-7z" />
            <path fill="currentColor" d="M15 14h3v1h-3zM16 17h1v2h-1z" />
          </g>
        </svg>
        <span className="flex min-w-0 flex-col gap-0.5">
          <React.ViewTransition name={`project-${project.slug}`} default="none" share="hush-move">
            <TruncatedText text={project.name} className="w-fit max-w-full type-title" />
          </React.ViewTransition>
          <TruncatedText text={project.slug} className="type-caption text-foreground-3" />
        </span>
        <ArrowUpRightIcon
          aria-hidden="true"
          className="ml-auto size-4 shrink-0 text-foreground-3 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
        />
      </WorkspaceLink>
      <div className="my-5 flex-1 md:group-only/card:col-start-2 md:group-only/card:row-span-2 md:group-only/card:row-start-1 md:group-only/card:my-0">
        <EnvStrip envs={project.envs} org={org} project={project.slug} />
      </div>
      <div className="pointer-events-none flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <span className="type-label text-foreground-2">
          {summary.kind === "behind" ? `${project.missingCount} missing` : summary.text}
        </span>
        <span className="type-caption text-foreground-3">
          {plural(project.secretCount, "key", "keys")} · Updated <RelativeTime iso={project.updatedAt} />
        </span>
      </div>
    </ViewfinderFrame>
  );
}

/** `/[org]`: the project list with inline create, search, missing-value filter and client paging. */
export function ProjectsView({ org, projects }: { org: Org; projects: ProjectListItem[] }) {
  const [creating, setCreating] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);
  const filterRef = React.useRef<HTMLInputElement>(null);
  const newButtonRef = React.useRef<HTMLButtonElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const blocked = useWritesBlocked();

  const [missingOnly, setMissingOnly] = React.useState(false);
  const showFilter = projects.length > 1;
  const missing = React.useMemo(() => projects.filter((p) => p.missingCount > 0), [projects]);
  const filtered = React.useMemo(
    () => filterProjects(missingOnly ? missing : projects, query),
    [projects, missing, missingOnly, query],
  );
  const visible = filtered.slice(0, limit);
  const left = filtered.length - visible.length;

  function openCreate(opener: HTMLElement | null) {
    if (blocked) return;
    openerRef.current = opener ?? newButtonRef.current;
    setCreating(true);
  }

  function closeCreate() {
    setCreating(false);
    requestAnimationFrame(() => {
      const target = openerRef.current?.isConnected ? openerRef.current : newButtonRef.current;
      target?.focus();
    });
  }

  useShortcut("n", () => openCreate(newButtonRef.current), !creating);
  useShortcut("/", () => filterRef.current?.focus(), showFilter);

  return (
    <div>
      <PageHeader
        title="Projects"
        actions={
          projects.length > 0 && (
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
          )
        }
      />

      {creating ? <CreateProjectPanel org={org.slug} onClose={closeCreate} /> : null}

      {projects.length === 0 ? (
        creating ? null : (
          <EmptyState
            icon="folder"
            title="No projects yet"
            body="A project holds the secrets for one app, split into dev, staging and prod."
            action={
              <GuardedButton
                ref={newButtonRef}
                variant="primary"
                onClick={(e) => openCreate(e.currentTarget)}
                aria-keyshortcuts="n"
              >
                Create project
              </GuardedButton>
            }
            caption={
              <>
                Then run <code className="type-mono-sm text-foreground-2">hush init</code> in the repo.
              </>
            }
          />
        )
      ) : (
        <div className="flex flex-col gap-6">
          {showFilter ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-80 max-sm:w-full">
                <SearchIcon
                  className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-foreground-3"
                  aria-hidden="true"
                />
                <Input
                  ref={filterRef}
                  type="search"
                  placeholder="Search projects"
                  aria-label="Filter projects"
                  aria-keyshortcuts="/"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(PAGE);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && query) {
                      e.preventDefault();
                      setQuery("");
                    }
                  }}
                  className="h-10 w-full border-line pr-9 pl-9"
                />
                {!query ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 border border-line bg-surface px-1.5 py-0.5 type-pixel-11 text-foreground-3 max-sm:hidden"
                  >
                    /
                  </span>
                ) : null}
              </div>
              <ToggleGroup
                type="single"
                aria-label="Project status"
                value={missingOnly ? "missing" : "all"}
                onValueChange={(v) => {
                  if (v) {
                    React.startTransition(() => {
                      setMissingOnly(v === "missing");
                      setLimit(PAGE);
                    });
                  }
                }}
                className="h-10 border-line max-sm:w-full [&_button]:max-sm:flex-1"
              >
                <ToggleGroupItem value="all">
                  All projects <span className="type-caption">{projects.length}</span>
                </ToggleGroupItem>
                <ToggleGroupItem value="missing">
                  Missing values <span className="type-caption">{missing.length}</span>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          ) : null}

          {filtered.length === 0 ? (
            <ViewfinderFrame as="section">
              <div className="reading-plate flex flex-col items-start gap-4 p-6 max-sm:p-4">
                <p className="type-body text-foreground-2" role="status">
                  {query.trim() ? `No projects match “${query.trim()}”.` : "No projects have missing values."}
                </p>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setQuery("");
                    setMissingOnly(false);
                    filterRef.current?.focus();
                  }}
                >
                  Clear filter
                </Button>
              </div>
            </ViewfinderFrame>
          ) : (
            <section
              aria-label={`Projects in ${org.name}`}
              className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3"
            >
              {visible.map((project) => (
                <React.ViewTransition key={project.id} default="none" update="hush-reflow">
                  <ProjectCard org={org.slug} project={project} />
                </React.ViewTransition>
              ))}
              {left > 0 && (
                <Button
                  variant="secondary"
                  className="col-span-full justify-self-center"
                  onClick={() => setLimit((n) => n + PAGE)}
                >
                  Show {Math.min(PAGE, left)} more <span className="tabular-nums">({left} left)</span>
                </Button>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
