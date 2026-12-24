"use client";

import type { ProjectListItem } from "@hush/shared";
import { PlusIcon } from "lucide-react";
import * as React from "react";
import { EmptyState } from "@/components/q/empty-state";
import { EnvStrip } from "@/components/q/env-strip";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { RelativeTime } from "@/components/q/relative-time";
import { SearchField } from "@/components/q/search-field";
import { TruncatedText } from "@/components/q/truncated-text";
import { useShortcut } from "@/components/q/use-shortcut";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { GuardedButton, useWritesBlocked } from "@/components/q/write-guard";
import { SetupStrip } from "@/components/setup/setup-strip";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { envSummary, filterProjects } from "@/lib/format";
import type { SetupStep } from "@/lib/setup";
import { CreateProjectPanel } from "./create-project-panel";

const PAGE = 50;

type Org = { slug: string; name: string };

function ProjectCard({ org, project }: { org: string; project: ProjectListItem }) {
  const summary = envSummary(project);
  return (
    <ViewfinderFrame as="article" className="group/card flex min-w-0 flex-col gap-2 px-pane pt-3 pb-2">
      <div className="flex min-w-0 items-center gap-3">
        <WorkspaceLink
          href={`/${org}/${project.slug}`}
          className="project-link group flex min-w-0 flex-1 items-center gap-3 outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
        >
          <svg aria-hidden="true" viewBox="0 0 32 28" shapeRendering="crispEdges" className="w-8 shrink-0 text-primary">
            <path fill="currentColor" d="M1 2h11v1h2v2h16v2h1v18H1z" />
            <path fill="var(--plate)" d="M3 7h25v10H3z" />
            <path fill="var(--primary-foreground)" d="M4 8h23v10H4z" />
            <g className="folder-front">
              <path fill="currentColor" d="M1 10h30v15H1z" />
              <path fill="var(--primary-foreground)" d="M13 15h1v-2h1v-1h3v1h1v2h1v6h-7z" />
              <path fill="currentColor" d="M15 14h3v1h-3zM16 17h1v2h-1z" />
            </g>
          </svg>
          <span className="flex min-w-0 flex-col">
            <React.ViewTransition name={`project-${project.slug}`} default="none" share="hush-move">
              <TruncatedText text={project.name} className="w-fit max-w-full type-title" />
            </React.ViewTransition>
            <TruncatedText text={project.slug} className="type-caption text-foreground-3" />
          </span>
        </WorkspaceLink>
        <div className="pointer-events-none flex shrink-0 flex-col items-end">
          <span className="type-label leading-6 text-foreground-2">
            {summary.kind === "behind" ? `${project.missingCount} missing` : summary.text}
          </span>
          <span className="type-caption text-foreground-3">
            <RelativeTime iso={project.updatedAt} />
          </span>
        </div>
      </div>
      <div className="-mx-2">
        <EnvStrip envs={project.envs} org={org} project={project.slug} />
      </div>
    </ViewfinderFrame>
  );
}

/** `/[org]`: the project list with inline create, search, missing-value filter and client paging. */
export function ProjectsView({
  org,
  projects,
  setup = null,
}: {
  org: Org;
  projects: ProjectListItem[];
  /** Where the guided setup stopped. Null when it is finished, skipped or unknown. */
  setup?: { next: SetupStep; count: number } | null;
}) {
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
    <Page>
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

      {setup && !creating ? <SetupStrip org={org.slug} {...setup} /> : null}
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
                New here?{" "}
                <WorkspaceLink
                  href={`/${org.slug}?setup`}
                  className="relative text-accent-text underline underline-offset-4"
                >
                  Use the guided setup
                </WorkspaceLink>
                .
              </>
            }
          />
        )
      ) : (
        <div className="flex flex-col gap-5">
          {showFilter ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SearchField
                ref={filterRef}
                label="Search projects"
                shortcut="/"
                value={query}
                onChange={(v) => {
                  setQuery(v);
                  setLimit(PAGE);
                }}
              />
              <ToggleGroup
                type="single"
                aria-label="Project status"
                value={missingOnly ? "missing" : "all"}
                // Not in a transition: React would hand the focus back here while someone already types in the search.
                onValueChange={(v) => {
                  if (!v) return;
                  setMissingOnly(v === "missing");
                  setLimit(PAGE);
                }}
                className="max-sm:w-full [&_button]:max-sm:flex-1"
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
              className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3"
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
    </Page>
  );
}
