"use client";

import type { AuditEvent, AuditListResponse } from "@hush/shared";
import { ClockIcon, DownloadIcon, SearchIcon, XIcon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { listAuditEventsAction } from "@/app/(app)/[org]/actions";
import { BlockLoader } from "@/components/q/block-loader";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { PendingLabel, useDelayedFlag } from "@/components/q/pending-label";
import { useShortcut } from "@/components/q/use-shortcut";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import {
  AUDIT_GROUP_TABS,
  type AuditGroupFilter,
  downloadNdjson,
  groupEventsByDay,
  matchesQuickFilter,
  mergeEventsById,
  type TimezoneMode,
} from "./audit-helpers";
import { AuditRow } from "./audit-row";

export type AuditProjectOption = { slug: string; name: string };

const PAGE_LIMIT = 50;
const ALL_PROJECTS_VALUE = "__all__";

export function AuditView({
  org,
  initial,
  projects,
}: {
  org: { slug: string; name: string };
  initial: AuditListResponse;
  projects: AuditProjectOption[];
}) {
  const handleFailure = useActionFailure();

  const [events, setEvents] = React.useState<AuditEvent[]>(initial.events);
  const [nextCursor, setNextCursor] = React.useState<string | null>(initial.nextCursor);
  const [group, setGroup] = React.useState<AuditGroupFilter>("all");
  const [project, setProject] = React.useState<string | null>(null);
  const [quickFilter, setQuickFilter] = React.useState("");
  const [tzPreference, setTzPreference] = React.useState<TimezoneMode>("local");
  const [hydrated, setHydrated] = React.useState(false);
  const [referenceNow, setReferenceNow] = React.useState<Date | null>(null);
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => new Set());
  const [loadingQuery, setLoadingQuery] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);

  const showQueryLoader = useDelayedFlag(loadingQuery);
  const requestSeqRef = React.useRef(0);
  const quickFilterRef = React.useRef<HTMLInputElement>(null);
  const rowButtonsRef = React.useRef<Map<string, HTMLButtonElement>>(new Map());

  React.useEffect(() => {
    setHydrated(true);
    setReferenceNow(new Date());
  }, []);

  const effectiveTz: TimezoneMode = hydrated ? tzPreference : "utc";

  const visibleEvents = React.useMemo(
    () => (quickFilter.trim() ? events.filter((event) => matchesQuickFilter(event, quickFilter)) : events),
    [events, quickFilter],
  );

  const dayGroups = React.useMemo(
    () => groupEventsByDay(visibleEvents, effectiveTz, referenceNow),
    [visibleEvents, effectiveTz, referenceNow],
  );

  const registerRowButton = React.useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) {
      rowButtonsRef.current.set(id, el);
    } else {
      rowButtonsRef.current.delete(id);
    }
  }, []);

  const focusRowByDelta = React.useCallback(
    (delta: 1 | -1) => {
      if (visibleEvents.length === 0) return;
      const activeEl = document.activeElement;
      const currentIdx = visibleEvents.findIndex((e) => rowButtonsRef.current.get(e.id) === activeEl);
      let nextIdx: number;
      if (currentIdx === -1) {
        nextIdx = delta === 1 ? 0 : visibleEvents.length - 1;
      } else {
        nextIdx = Math.max(0, Math.min(visibleEvents.length - 1, currentIdx + delta));
      }
      const nextEvent = visibleEvents[nextIdx];
      if (!nextEvent) return;
      const btn = rowButtonsRef.current.get(nextEvent.id);
      if (btn) {
        btn.focus();
        btn.scrollIntoView({ block: "nearest" });
      }
    },
    [visibleEvents],
  );

  useShortcut("j", () => focusRowByDelta(1), visibleEvents.length > 0);
  useShortcut("k", () => focusRowByDelta(-1), visibleEvents.length > 0);
  useShortcut("/", () => {
    quickFilterRef.current?.focus();
    quickFilterRef.current?.select();
  });
  useShortcut(
    "Escape",
    () => {
      setExpandedIds((prev) => (prev.size > 0 ? new Set() : prev));
    },
    expandedIds.size > 0,
  );

  const runFilteredQuery = React.useCallback(
    async (nextGroup: AuditGroupFilter, nextProject: string | null) => {
      const prevGroup = group;
      const prevProject = project;
      const seq = ++requestSeqRef.current;

      setGroup(nextGroup);
      setProject(nextProject);
      setLoadingQuery(true);
      setLoadingMore(false);

      try {
        const res = await listAuditEventsAction(org.slug, {
          group: nextGroup === "all" ? null : nextGroup,
          project: nextProject,
          limit: PAGE_LIMIT,
        });
        if (seq !== requestSeqRef.current) return;
        if (!res.ok) {
          setGroup(prevGroup);
          setProject(prevProject);
          if (!handleFailure(res.error)) {
            toast(res.error.message);
          }
          return;
        }
        setEvents(res.data.events);
        setNextCursor(res.data.nextCursor);
        setExpandedIds(new Set());
      } catch {
        if (seq !== requestSeqRef.current) return;
        setGroup(prevGroup);
        setProject(prevProject);
        handleFailure("network");
      } finally {
        if (seq === requestSeqRef.current) {
          setLoadingQuery(false);
        }
      }
    },
    [group, project, org.slug, handleFailure],
  );

  const loadOlder = React.useCallback(async () => {
    if (!nextCursor || loadingMore || loadingQuery) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);

    try {
      const res = await listAuditEventsAction(org.slug, {
        group: group === "all" ? null : group,
        project,
        cursor: nextCursor,
        limit: PAGE_LIMIT,
      });
      if (seq !== requestSeqRef.current) return;
      if (!res.ok) {
        if (!handleFailure(res.error)) {
          toast(res.error.message);
        }
        return;
      }
      setEvents((prev) => mergeEventsById(prev, res.data.events));
      setNextCursor(res.data.nextCursor);
    } catch {
      if (seq !== requestSeqRef.current) return;
      handleFailure("network");
    } finally {
      if (seq === requestSeqRef.current) {
        setLoadingMore(false);
      }
    }
  }, [nextCursor, loadingMore, loadingQuery, org.slug, group, project, handleFailure]);

  const toggleExpanded = React.useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleFilterRequestId = React.useCallback((reqId: string) => {
    setQuickFilter(reqId);
  }, []);

  const handleExport = React.useCallback(() => {
    if (visibleEvents.length === 0) return;
    downloadNdjson(org.slug, visibleEvents);
    toast(`Exported ${visibleEvents.length} loaded ${visibleEvents.length === 1 ? "event" : "events"} as NDJSON.`);
  }, [org.slug, visibleEvents]);

  const clearAllFilters = React.useCallback(() => {
    setQuickFilter("");
    if (group !== "all" || project !== null) {
      void runFilteredQuery("all", null);
    }
  }, [group, project, runFilteredQuery]);

  const hasServerFilters = group !== "all" || project !== null;
  const hasQuickFilter = quickFilter.trim().length > 0;

  return (
    <div>
      <PageHeader
        title="Audit log"
        actions={
          <>
            <Button
              variant="secondary"
              size="default"
              onClick={() => setTzPreference((prev) => (prev === "local" ? "utc" : "local"))}
              aria-pressed={tzPreference === "utc"}
              aria-label={
                tzPreference === "local"
                  ? "Timestamps in local time. Switch to UTC."
                  : "Timestamps in UTC. Switch to local time."
              }
              title="Toggle Local / UTC timestamps"
              className="gap-1.5"
            >
              <ClockIcon className="size-3.5 text-foreground-3" strokeWidth={1.5} aria-hidden="true" />
              <span className="inline-flex items-center gap-1 type-caption">
                <span className={tzPreference === "local" ? "text-foreground" : "text-foreground-3"}>LOCAL</span>
                <span className="text-foreground-3" aria-hidden="true">
                  /
                </span>
                <span className={tzPreference === "utc" ? "text-foreground" : "text-foreground-3"}>UTC</span>
              </span>
            </Button>

            <Button
              variant="secondary"
              size="default"
              disabled={visibleEvents.length === 0}
              onClick={handleExport}
              title="Download loaded events as NDJSON"
            >
              <DownloadIcon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Export JSON</span>
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-full overflow-x-auto max-sm:w-full">
            <ToggleGroup
              type="single"
              value={group}
              onValueChange={(value) => {
                if (!value || value === group) return;
                void runFilteredQuery(value as AuditGroupFilter, project);
              }}
              aria-label="Filter by event category"
              className="max-sm:w-full"
            >
              {AUDIT_GROUP_TABS.map((tab) => (
                <ToggleGroupItem
                  key={tab.value}
                  value={tab.value}
                  className="max-sm:flex-1 max-sm:px-2 max-[365px]:px-1 max-[365px]:text-xs"
                >
                  {tab.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center lg:flex-1 lg:justify-end">
            <div className="w-full sm:w-48">
              <Select
                value={project ?? ALL_PROJECTS_VALUE}
                onValueChange={(value) => {
                  const nextProject = value === ALL_PROJECTS_VALUE ? null : value;
                  if (nextProject === project) return;
                  void runFilteredQuery(group, nextProject);
                }}
              >
                <SelectTrigger aria-label="Filter by project">
                  <SelectValue placeholder="All projects" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_PROJECTS_VALUE}>All projects</SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.slug} value={p.slug}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-3"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <Input
                ref={quickFilterRef}
                value={quickFilter}
                onChange={(e) => setQuickFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && quickFilter) {
                    e.stopPropagation();
                    setQuickFilter("");
                  }
                }}
                placeholder="Filter loaded events"
                aria-label="Filter loaded events"
                className="pr-9 pl-8"
              />
              {hasQuickFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuickFilter("");
                    quickFilterRef.current?.focus();
                  }}
                  aria-label="Clear quick filter"
                  className="absolute top-1/2 right-1.5 inline-flex size-7 -translate-y-1/2 items-center justify-center text-foreground-3 transition-[background-color,color] duration-120 hover:bg-hover hover:text-foreground max-sm:size-9"
                >
                  <XIcon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                </button>
              ) : (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 border border-line bg-surface px-1.5 py-0.5 type-caption text-foreground-3 md:inline-block"
                >
                  /
                </span>
              )}
            </div>
          </div>
        </div>

        {showQueryLoader || hasQuickFilter ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2 type-caption text-foreground-3">
              {showQueryLoader ? (
                <>
                  <BlockLoader />
                  <span>Updating audit ledger…</span>
                </>
              ) : (
                <span>
                  Showing {visibleEvents.length} of {events.length} loaded {events.length === 1 ? "event" : "events"}
                </span>
              )}
            </div>
            {hasQuickFilter ? (
              <button
                type="button"
                onClick={() => setQuickFilter("")}
                className="type-caption text-foreground-2 underline underline-offset-4 transition-colors hover:text-foreground"
              >
                Clear quick filter
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {visibleEvents.length === 0 ? (
        !hasServerFilters && !hasQuickFilter ? (
          <EmptyState title="No events yet" body="Sign-ins, reveals and every change will appear here." />
        ) : hasQuickFilter && events.length > 0 ? (
          <EmptyState
            icon="log"
            title="No loaded events match"
            body={`None of the ${events.length} loaded ${events.length === 1 ? "event" : "events"} match "${quickFilter.trim()}". Quick filter searches loaded rows only.`}
            action={
              <Button variant="secondary" onClick={() => setQuickFilter("")}>
                Clear quick filter
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon="log"
            title="No matching events"
            body="No audit events match the active category or project filter."
            action={
              <Button variant="secondary" onClick={clearAllFilters}>
                Clear filters
              </Button>
            }
          />
        )
      ) : (
        <ViewfinderFrame>
          <div
            className={cn("reading-plate overflow-clip transition-opacity duration-150", loadingQuery && "opacity-60")}
            aria-busy={loadingQuery || undefined}
          >
            <div
              aria-hidden="true"
              className="hidden grid-cols-[20px_70px_108px_minmax(150px,1fr)_minmax(150px,1.2fr)_116px_18px] items-center gap-3 border-line border-b bg-chrome px-3 py-2 type-th text-foreground-3 md:grid"
            >
              <span />
              <span>Time</span>
              <span>Action</span>
              <span>Actor</span>
              <span>Target</span>
              <span className="text-right">IP</span>
              <span />
            </div>

            {dayGroups.map((dayGroup) => (
              <section key={dayGroup.key} aria-label={dayGroup.label}>
                <div className="sticky top-0 z-10 flex h-10 items-center justify-between gap-3 border-line border-b bg-surface px-3">
                  <h2 className="type-body-strong text-foreground">{dayGroup.label}</h2>
                  <span className="shrink-0 type-caption text-foreground-3">
                    {dayGroup.events.length} {dayGroup.events.length === 1 ? "event" : "events"}
                    {effectiveTz === "utc" ? " · UTC" : ""}
                  </span>
                </div>

                <div>
                  {dayGroup.events.map((event, idx) => (
                    <AuditRow
                      key={event.id}
                      event={event}
                      tz={effectiveTz}
                      expanded={expandedIds.has(event.id)}
                      isFirstInDay={idx === 0}
                      isLastInDay={idx === dayGroup.events.length - 1}
                      activeQuickFilter={quickFilter}
                      onToggle={() => toggleExpanded(event.id)}
                      onFilterRequestId={handleFilterRequestId}
                      registerButton={(el) => registerRowButton(event.id, el)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-line border-t bg-chrome px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 type-caption text-foreground-3">
              <span>
                {hasQuickFilter
                  ? `${visibleEvents.length} of ${events.length} loaded`
                  : `${events.length} ${events.length === 1 ? "event" : "events"} loaded`}
                {nextCursor === null ? " · End of log" : ""}
              </span>
              <span className="hidden md:inline" aria-hidden="true">
                ·
              </span>
              <span className="hidden md:inline">J/K NAV · ENTER INSPECT · / FILTER</span>
            </div>

            {nextCursor !== null ? (
              <Button
                variant="secondary"
                size="default"
                disabled={loadingMore || loadingQuery}
                onClick={() => void loadOlder()}
              >
                <PendingLabel pending={loadingMore} idle="Load older events" busy="Loading…" />
              </Button>
            ) : null}
          </div>
        </ViewfinderFrame>
      )}
    </div>
  );
}
