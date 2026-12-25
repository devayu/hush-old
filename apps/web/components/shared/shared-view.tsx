"use client";

import type { SharedKeyItem, SharedKeysResponse } from "@hush/shared";
import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { SetCell } from "@/components/matrix/diff-matrix";
import { EmptyState } from "@/components/q/empty-state";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { Pane, PaneBar, PaneScroll } from "@/components/q/pane";
import { RelativeTime } from "@/components/q/relative-time";
import { SearchField } from "@/components/q/search-field";
import { useArrivals } from "@/components/q/use-arrivals";
import { useShortcut } from "@/components/q/use-shortcut";
import { GuardedButton, useWritesBlocked } from "@/components/q/write-guard";
import { filterKeys, plural, projectsUsing } from "@/lib/secrets";
import { cn } from "@/lib/utils";
import { AddSharedDialog } from "./add-shared-dialog";
import { SharedKeySheet } from "./shared-key-sheet";

const TH =
  "sticky top-0 z-10 h-row border-line border-b bg-surface px-pane text-left align-middle type-th text-foreground-3";
const TD =
  "border-line border-b px-pane align-middle transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover max-md:hidden";

const usedBy = (item: SharedKeyItem) => {
  const n = projectsUsing(item.usedBy).length;
  return n === 0 ? "Not used yet" : plural(n, "project", "projects");
};

/** `/[org]/shared`: one line for each shared key. Opening it shows its values and the projects that use it. */
export function SharedView({
  org,
  shared,
  openKey,
  openNew,
}: {
  org: string;
  shared: SharedKeysResponse;
  openKey: string | null;
  openNew: boolean;
}) {
  const router = useRouter();
  const blocked = useWritesBlocked();
  const [query, setQuery] = React.useState("");
  const [adding, setAdding] = React.useState(openNew && !blocked);
  const [open, setOpen] = React.useState(openKey);
  const filterRef = React.useRef<HTMLInputElement>(null);
  const { environments, keys } = shared;
  const visible = filterKeys(keys, query);
  const idOf = (k: SharedKeyItem) => `${k.key} ${environments.map((e) => k.values[e.slug]?.version ?? 0).join(".")}`;
  const arrived = useArrivals(keys.map(idOf));
  const current = keys.find((k) => k.key === open);

  // Handled once, so a refresh doesn't open anything again.
  React.useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useShortcut("/", () => filterRef.current?.focus());
  useShortcut("n", () => !blocked && setAdding(true), !adding && !current);

  const add = (
    <GuardedButton variant="primary" onClick={() => setAdding(true)} aria-keyshortcuts="n">
      <PlusIcon strokeWidth={1.5} aria-hidden="true" />
      <span className="max-sm:sr-only">Add shared key</span>
    </GuardedButton>
  );

  return (
    <Page fit>
      <PageHeader title="Shared keys" actions={keys.length > 0 ? add : null} />
      {keys.length === 0 ? (
        <EmptyState
          icon="key"
          title="One key, many projects"
          body="Save a value here once and use it in every project that needs it. Change it here, and they all have the new one."
          action={
            <GuardedButton variant="primary" onClick={() => setAdding(true)}>
              Add shared key
            </GuardedButton>
          }
        />
      ) : (
        <Pane>
          <PaneBar>
            <p className="type-label tabular-nums text-foreground-2" role="status">
              {query.trim()
                ? `${visible.length} of ${plural(keys.length, "key", "keys")}`
                : plural(keys.length, "shared key", "shared keys")}
            </p>
            <SearchField
              ref={filterRef}
              label="Filter shared keys"
              shortcut="/"
              value={query}
              onChange={setQuery}
              className="w-56 sm:[&_input]:h-8"
            />
          </PaneBar>
          <PaneScroll className="scroll-pt-row">
            <table className="w-full border-separate border-spacing-0 type-body md:table-fixed">
              <caption className="sr-only">Shared keys</caption>
              <colgroup>
                <col />
                {environments.map((e) => (
                  <col key={e.slug} className="md:w-28" />
                ))}
                <col className="md:w-32" />
                <col className="md:w-0 lg:w-40" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className={cn(TH, "max-md:h-8")}>
                    Key
                  </th>
                  {environments.map((e) => (
                    <th key={e.slug} scope="col" className={cn(TH, "max-md:hidden")}>
                      {e.slug}
                    </th>
                  ))}
                  <th scope="col" className={cn(TH, "max-md:hidden")}>
                    Used by
                  </th>
                  <th scope="col" className={cn(TH, "max-lg:hidden")}>
                    Last read
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr
                    key={item.key}
                    data-arrived={arrived.has(idOf(item)) || undefined}
                    className="draft-row group relative h-row max-md:h-14"
                  >
                    <th
                      scope="row"
                      className="max-w-0 border-line border-b px-pane py-1 text-left align-middle font-normal transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover"
                    >
                      <button
                        type="button"
                        onClick={() => setOpen(item.key)}
                        className="block max-w-full truncate type-mono font-medium text-foreground after:absolute after:inset-0 after:content-['']"
                      >
                        {item.key}
                      </button>
                      <span className="block truncate type-caption text-foreground-3 md:hidden">
                        {environments
                          .filter((e) => item.values[e.slug])
                          .map((e) => e.slug)
                          .join(", ")}{" "}
                        · {usedBy(item)}
                      </span>
                    </th>
                    {environments.map((e) => {
                      const cell = item.values[e.slug];
                      return (
                        <td key={e.slug} className={TD}>
                          {cell ? (
                            <SetCell cell={cell} />
                          ) : (
                            <span className="type-caption text-foreground-3">Not set</span>
                          )}
                        </td>
                      );
                    })}
                    <td className={cn(TD, "type-label tabular-nums text-foreground-2")}>{usedBy(item)}</td>
                    <td className={cn(TD, "whitespace-nowrap max-lg:hidden")}>
                      {item.lastRead ? (
                        <RelativeTime iso={item.lastRead.at} extra={`by ${item.lastRead.by ?? "system"}`} />
                      ) : (
                        <span className="type-caption text-foreground-3">Never</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length === 0 ? (
              <p className="p-8 type-body text-foreground-2 [overflow-wrap:anywhere] max-sm:p-4" role="status">
                No keys match “{query.trim()}”.
              </p>
            ) : null}
          </PaneScroll>
        </Pane>
      )}
      {adding ? (
        <AddSharedDialog
          org={org}
          environments={environments}
          existing={keys}
          onClose={() => setAdding(false)}
          onAdded={(key) => {
            setAdding(false);
            // Its sheet has Link projects, the next thing to do.
            setOpen(key);
            router.refresh();
          }}
        />
      ) : null}
      {current ? (
        <SharedKeySheet
          key={current.key}
          org={org}
          item={current}
          environments={environments}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Page>
  );
}
