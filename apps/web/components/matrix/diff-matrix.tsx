"use client";

import type { MatrixCell, MatrixEnvSummary, MatrixKeyRow } from "@hush/shared";
import { LinkIcon } from "lucide-react";
import * as React from "react";
import { PaneScroll } from "@/components/q/pane";
import { actorName, cellState, compactAge, shortTimestamp, spokenAge } from "@/lib/secrets";
import { cn } from "@/lib/utils";
import { useGridTooltip } from "./grid-tooltip";

type Pos = { r: number; c: number };

export type CellTarget = { key: string; env: string; el: HTMLElement };

const PAGE = 10;

function cellId(r: number, c: number): string {
  return `${r}:${c}`;
}

export function SetCell({ cell }: { cell: MatrixCell }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 max-sm:gap-1">
      {cell.shared ? (
        <LinkIcon aria-hidden="true" strokeWidth={2.5} className="size-3 shrink-0 text-mark" />
      ) : (
        <span aria-hidden="true" className="inline-block size-2.5 shrink-0 bg-mark" />
      )}
      <span className="min-w-0 truncate type-label tabular-nums text-foreground-3" suppressHydrationWarning>
        v{cell.version}
        <span className="max-sm:hidden" suppressHydrationWarning>
          {" "}
          · {compactAge(cell.updatedAt)}
        </span>
      </span>
    </span>
  );
}

const MatrixRow = React.memo(function MatrixRow({
  row,
  r,
  envs,
  activeCol,
}: {
  row: MatrixKeyRow;
  r: number;
  envs: MatrixEnvSummary[];
  /** Column holding the roving tab stop in this row, or -1. */
  activeCol: number;
}) {
  return (
    <tr aria-rowindex={r + 2} className="group h-row max-sm:h-13 hover:bg-hover">
      <th
        scope="row"
        data-cell={cellId(r, 0)}
        data-tip={row.key}
        data-tip-truncated=""
        tabIndex={activeCol === 0 ? 0 : -1}
        className="sticky left-0 z-10 max-w-0 border-line border-r border-b bg-surface px-2 sm:px-pane text-left font-normal group-hover:shadow-[inset_0_0_0_9999px_var(--hover)]"
      >
        <span
          data-truncates=""
          className="block truncate type-mono font-medium text-foreground max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere] max-sm:type-mono-sm"
        >
          {row.key}
        </span>
      </th>
      {envs.map((env, i) => {
        const c = i + 1;
        const state = cellState(row, env.slug);
        const cell = row.cells[env.slug];
        let label: string;
        let tip: string | undefined;
        if (state === "set" && cell) {
          const shared = cell.shared ? `shared key ${cell.shared.key}, ` : "";
          label = `${row.key} in ${env.slug}: set, ${shared}version ${cell.version}, updated ${spokenAge(cell.updatedAt)}`;
          tip = `${cell.shared ? `Shared key ${cell.shared.key} (${cell.shared.env}) · ` : ""}v${cell.version} · updated ${shortTimestamp(cell.updatedAt)} by ${actorName(cell.updatedBy)}`;
        } else if (state === "missing") {
          label = `${row.key} in ${env.slug}: missing`;
          tip = `Add ${row.key} to ${env.slug}`;
        } else {
          label = `${row.key} in ${env.slug}: no access`;
        }
        return (
          <td
            key={env.slug}
            // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: native grid table, roving tabindex.
            role="gridcell"
            aria-label={label}
            data-cell={cellId(r, c)}
            data-state={state}
            data-tip={tip}
            tabIndex={activeCol === c ? 0 : -1}
            suppressHydrationWarning
            className={cn(
              "group/cell relative border-line border-b px-1 text-center whitespace-nowrap sm:px-pane sm:text-left",
              state !== "no-access" && "cursor-pointer transition-colors duration-150 hover:bg-elevated",
            )}
          >
            {state === "set" && cell ? (
              <SetCell cell={cell} />
            ) : state === "missing" ? (
              <span className="inline-flex max-w-full items-center gap-2 max-sm:gap-1">
                <span
                  aria-hidden="true"
                  className="dither-50 dither-ink-muted max-sm:hidden inline-block size-2.5 shrink-0"
                />
                <span className="type-label max-sm:type-caption text-foreground-3 group-hover/cell:hidden group-focus-visible/cell:hidden">
                  Missing
                </span>
                <span
                  aria-hidden="true"
                  className="hidden type-label text-accent-text group-hover/cell:inline group-focus-visible/cell:inline"
                >
                  + Add
                </span>
              </span>
            ) : (
              <span className="inline-flex max-w-full items-center gap-2 max-sm:gap-1">
                <span aria-hidden="true" className="dither-25 max-sm:hidden inline-block size-2 shrink-0" />
                <span className="type-caption whitespace-normal text-foreground-3">No access</span>
              </span>
            )}
          </td>
        );
      })}
    </tr>
  );
});

/**
 * Keys x environments as a native `<table role="grid">` with a roving tabindex. The panel scrolls, under a
 * sticky header row and key column. A line marks the right edge while columns are cut off there.
 */
export function DiffMatrix({
  projectName,
  envs,
  rows,
  totalKeys,
  missingByEnv,
  onOpenSet,
  onOpenMissing,
}: {
  projectName: string;
  envs: MatrixEnvSummary[];
  rows: MatrixKeyRow[];
  totalKeys: number;
  missingByEnv: Record<string, string[]>;
  onOpenSet: (t: CellTarget) => void;
  onOpenMissing: (t: CellTarget) => void;
}) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const cornerRef = React.useRef<HTMLTableCellElement>(null);
  const headRef = React.useRef<HTMLTableSectionElement>(null);
  const [active, setActive] = React.useState<Pos>({ r: 0, c: 1 });
  const focusNext = React.useRef(false);
  const [clippedRight, setClippedRight] = React.useState(false);
  const [pad, setPad] = React.useState({ top: 56, left: 200 });
  const tooltip = useGridTooltip();

  const lastR = rows.length - 1;
  const lastC = envs.length;

  // Keep the tab stop inside the grid when rows or columns change.
  React.useEffect(() => {
    setActive((p) => ({ r: Math.min(p.r, Math.max(0, lastR)), c: Math.min(p.c, lastC) }));
  }, [lastR, lastC]);

  React.useLayoutEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-cell="${cellId(active.r, active.c)}"]`);
    el?.focus();
  }, [active]);

  // Edge cue + scroll padding so a focused cell never hides under the sticky header or key column.
  React.useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const measure = () => {
      setClippedRight(box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
      setPad({ top: headRef.current?.offsetHeight ?? 56, left: cornerRef.current?.offsetWidth ?? 200 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    if (box.firstElementChild) ro.observe(box.firstElementChild);
    box.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      box.removeEventListener("scroll", measure);
    };
  }, []);

  function move(r: number, c: number) {
    focusNext.current = true;
    setActive({ r: Math.max(0, Math.min(lastR, r)), c: Math.max(0, Math.min(lastC, c)) });
  }

  function activate(r: number, c: number, el: HTMLElement) {
    const row = rows[r];
    const env = envs[c - 1];
    if (!row || !env) return;
    const state = cellState(row, env.slug);
    tooltip.hide();
    if (state === "set") onOpenSet({ key: row.key, env: env.slug, el });
    else if (state === "missing") onOpenMissing({ key: row.key, env: env.slug, el });
  }

  function posOf(target: EventTarget | null): Pos | null {
    const el = target instanceof Element ? target.closest<HTMLElement>("[data-cell]") : null;
    const id = el?.dataset.cell;
    if (!id) return null;
    const [r, c] = id.split(":").map(Number);
    return { r: r as number, c: c as number };
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const p = posOf(e.target);
    if (!p) return;
    const ctrl = e.ctrlKey || e.metaKey;
    let handled = true;
    switch (e.key) {
      case "ArrowRight":
        move(p.r, p.c + 1);
        break;
      case "ArrowLeft":
        move(p.r, p.c - 1);
        break;
      case "ArrowDown":
        move(p.r + 1, p.c);
        break;
      case "ArrowUp":
        move(p.r - 1, p.c);
        break;
      case "Home":
        move(ctrl ? 0 : p.r, 0);
        break;
      case "End":
        move(ctrl ? lastR : p.r, lastC);
        break;
      case "PageDown":
        move(p.r + PAGE, p.c);
        break;
      case "PageUp":
        move(p.r - PAGE, p.c);
        break;
      case "Enter":
      case " ":
        activate(p.r, p.c, e.target as HTMLElement);
        break;
      default:
        handled = false;
    }
    if (handled) e.preventDefault();
  }

  return (
    <div className="relative flex min-h-0 flex-col">
      <PaneScroll
        ref={scrollRef}
        className="max-h-[max(240px,calc(100dvh-300px))] overflow-auto fit:max-h-none"
        style={{ scrollPaddingTop: pad.top, scrollPaddingLeft: pad.left }}
        {...tooltip.handlers}
      >
        <table
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: native <table role="grid"> keeps th scope semantics.
          role="grid"
          aria-label={`Keys across environments in ${projectName}`}
          aria-rowcount={rows.length + 1}
          aria-colcount={envs.length + 1}
          className="w-full table-fixed border-separate border-spacing-0 type-body [--key-min:110px] [--env-min:58px] sm:[--key-min:200px] sm:[--env-min:124px]"
          style={{ minWidth: `calc(var(--key-min) + ${envs.length} * var(--env-min))` }}
          onKeyDown={onKeyDown}
          onFocus={(e) => {
            const p = posOf(e.target);
            if (p && (p.r !== active.r || p.c !== active.c)) setActive(p);
          }}
          onClick={(e) => {
            const p = posOf(e.target);
            if (p && p.c > 0) activate(p.r, p.c, (e.target as Element).closest("[data-cell]") as HTMLElement);
          }}
        >
          <colgroup>
            {/* Leave room for three compact environment columns on phones. */}
            <col className="w-[clamp(110px,32vw,200px)] sm:w-[clamp(200px,25vw,320px)]" />
            {envs.map((e) => (
              <col key={e.slug} />
            ))}
          </colgroup>
          <thead ref={headRef}>
            <tr aria-rowindex={1}>
              <th
                ref={cornerRef}
                scope="col"
                className="sticky top-0 left-0 z-30 h-row max-sm:h-12 border-line border-r border-b bg-surface px-2 sm:px-pane text-left align-middle type-th text-foreground-3"
              >
                Key
              </th>
              {envs.map((env) => {
                const set = rows.reduce((n, r) => n + (r.cells[env.slug] ? 1 : 0), 0);
                const missing = missingByEnv[env.slug]?.length ?? 0;
                return (
                  <th
                    key={env.slug}
                    scope="col"
                    className="sticky top-0 z-20 h-row max-sm:h-12 border-line border-b bg-surface px-1 align-middle font-normal sm:px-pane sm:text-left"
                  >
                    <div className="flex flex-col items-center sm:flex-row sm:items-baseline sm:gap-2">
                      <span className="max-w-full truncate type-body-strong max-sm:type-label" title={env.slug}>
                        {env.slug}
                      </span>
                      <span className="max-w-full truncate type-caption tabular-nums text-foreground-3">
                        {set}/{totalKeys}
                      </span>
                      {missing > 0 && <span className="sr-only">{missing} missing</span>}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <MatrixRow key={row.key} row={row} r={r} envs={envs} activeCol={r === active.r ? active.c : -1} />
            ))}
          </tbody>
        </table>
      </PaneScroll>
      {clippedRight ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 right-px w-px bg-frame" />
      ) : null}
      {tooltip.node}
    </div>
  );
}
