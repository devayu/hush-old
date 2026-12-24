"use client";

import { ArrowLeftIcon, ChevronDownIcon, FolderIcon } from "lucide-react";
import { useParams } from "next/navigation";
import { useRef, useState, ViewTransition } from "react";
import { SearchField } from "@/components/q/search-field";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { filterProjects } from "@/lib/format";
import { cn } from "@/lib/utils";

type Project = { slug: string; name: string };

export function ProjectDirectory({ org, projects }: { org: string; projects: Project[] }) {
  const { project } = useParams<{ project: string }>();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const filter = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const matches = filterProjects(projects, query);
  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <aside className="flex min-h-0 min-w-0 flex-col lg:border-r lg:border-line lg:pr-6">
      <div className="flex items-center justify-between gap-3 shrink-0 lg:mb-4 lg:h-9">
        <WorkspaceLink
          href={`/${org}`}
          className="relative inline-flex items-center gap-2 type-body-strong text-foreground-2 hover:text-accent-text"
        >
          <ArrowLeftIcon className="size-4" /> All projects
        </WorkspaceLink>
        <button
          type="button"
          ref={trigger}
          className="inline-flex h-10 items-center gap-1 type-label text-accent-text lg:hidden"
          aria-expanded={open}
          aria-controls="project-directory"
          onClick={() => {
            if (open) close();
            else {
              setOpen(true);
              requestAnimationFrame(() => filter.current?.focus());
            }
          }}
        >
          Switch project <ChevronDownIcon className="size-4" />
        </button>
      </div>
      <nav
        aria-label="Project directory"
        id="project-directory"
        className={cn("flex min-h-0 flex-col gap-3", !open && "max-lg:hidden")}
      >
        <SearchField
          ref={filter}
          label="Find project"
          value={query}
          onChange={setQuery}
          onEscape={
            open
              ? () => {
                  close();
                  trigger.current?.focus();
                }
              : undefined
          }
          className="w-full shrink-0"
        />
        <div className="flex min-h-0 flex-col gap-0.5 overflow-auto max-lg:max-h-[min(40dvh,340px)] lg:max-h-[calc(100dvh-220px)] fit:max-h-none">
          {matches.map((item) => (
            <WorkspaceLink
              key={item.slug}
              href={`/${org}/${item.slug}`}
              onClick={close}
              aria-current={item.slug === project ? "page" : undefined}
              className={cn(
                "relative flex min-h-9 max-lg:min-h-11 shrink-0 items-center gap-2.5 px-3 type-body-strong focus-visible:-outline-offset-2",
                item.slug === project ? "text-primary-foreground" : "text-foreground-2 hover:bg-hover",
              )}
            >
              {item.slug === project ? (
                <ViewTransition name="current-project" default="none" share="hush-move">
                  <span aria-hidden="true" className="absolute inset-0 bg-selected" />
                </ViewTransition>
              ) : null}
              <FolderIcon className="relative size-4 shrink-0" />
              <span className="relative truncate" title={item.name}>
                {item.name}
              </span>
            </WorkspaceLink>
          ))}
          {query && !matches.length && (
            <p className="p-2 type-body text-foreground-3" role="status">
              No projects found
            </p>
          )}
        </div>
      </nav>
    </aside>
  );
}
