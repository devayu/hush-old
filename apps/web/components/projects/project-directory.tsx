"use client";

import { ArrowLeftIcon, ChevronDownIcon, FolderIcon, SearchIcon } from "lucide-react";
import { useParams } from "next/navigation";
import { useRef, useState, ViewTransition } from "react";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { Input } from "@/components/ui/input";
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
    <aside className="min-w-0 self-start lg:sticky lg:top-8 lg:border-r lg:border-line lg:pr-6">
      <div className="flex items-center justify-between gap-3 lg:mb-5 lg:h-10">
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
        className={cn("flex flex-col gap-3", !open && "max-lg:hidden")}
      >
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-foreground-3"
          />
          <Input
            ref={filter}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            type="search"
            placeholder="Find project"
            aria-label="Find project"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                close();
                if (open) trigger.current?.focus();
              }
            }}
            className="border-line pl-9"
          />
        </div>
        <div className="flex max-h-[min(40dvh,340px)] flex-col gap-1 overflow-auto lg:max-h-[calc(100dvh-220px)]">
          {matches.map((item) => (
            <WorkspaceLink
              key={item.slug}
              href={`/${org}/${item.slug}`}
              onClick={close}
              aria-current={item.slug === project ? "page" : undefined}
              className={cn(
                "relative flex min-h-11 shrink-0 items-center gap-2.5 px-3 type-body-strong focus-visible:-outline-offset-2",
                item.slug === project ? "bg-selected text-primary-foreground" : "text-foreground-2 hover:bg-hover",
              )}
            >
              {item.slug === project ? (
                <ViewTransition name="current-project" default="none" share="hush-move">
                  <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-primary-foreground" />
                </ViewTransition>
              ) : null}
              <FolderIcon className="size-4 shrink-0" />
              <span className="truncate" title={item.name}>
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
