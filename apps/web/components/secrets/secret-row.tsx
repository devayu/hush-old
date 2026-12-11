"use client";

import type { SecretMetaItem } from "@quickie/shared";
import { CheckIcon, CopyIcon, EyeIcon, EyeOffIcon, MoreHorizontalIcon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { BlockLoader } from "@/components/q/block-loader";
import { useDelayedFlag } from "@/components/q/pending-label";
import { RelativeTime } from "@/components/q/relative-time";
import { TruncatedText } from "@/components/q/truncated-text";
import { useWritesBlocked } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { relativeTime } from "@/lib/format";
import { actorName, valueLines } from "@/lib/secrets";
import { cn } from "@/lib/utils";
import { copyToClipboard, type RevealState, useReveal, useWorkspace } from "./reveal";

export type RowApi = { toggle: () => void; copy: () => void };

const COPIED_MS = 1500;

/** The value well: dithered bar while masked, solid plate when revealed. Never dither behind text. */
function MaskedValue({
  secretKey,
  state,
  secondsLeft,
  onDissolved,
  onRetry,
}: {
  secretKey: string;
  state: RevealState;
  secondsLeft: number;
  onDissolved: () => void;
  onRetry: () => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const blockId = React.useId();
  const visible = state.s === "revealed";

  React.useEffect(() => {
    if (!visible) setExpanded(false);
  }, [visible]);

  if (state.s === "error") {
    return (
      <span className="flex h-6 items-center gap-2 type-caption text-destructive-text">
        Couldn't load the value.
        <button
          type="button"
          onClick={onRetry}
          className="type-caption text-foreground underline decoration-frame underline-offset-2 hover:decoration-foreground"
        >
          Retry
        </button>
      </span>
    );
  }

  if (state.s === "revealed") {
    const { first, more } = valueLines(state.value);
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="flex h-6 min-w-0 flex-1 basis-32 items-center gap-2 bg-revealed px-2">
            {state.value === "" ? (
              <span className="type-mono text-foreground-3">""</span>
            ) : (
              <span className="min-w-0 truncate type-mono text-foreground" data-1p-ignore>
                {first}
              </span>
            )}
            {more > 0 ? (
              <span className="shrink-0 type-caption tabular-nums text-foreground-3">
                +{more} {more === 1 ? "line" : "lines"}
              </span>
            ) : null}
          </span>
          {more > 0 ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={blockId}
              onClick={() => setExpanded((v) => !v)}
              className="shrink-0 type-caption text-foreground underline decoration-frame underline-offset-2 hover:decoration-foreground"
            >
              {expanded ? "Collapse" : "Expand"}
            </button>
          ) : null}
          <span className="shrink-0 type-caption tabular-nums whitespace-nowrap text-warning-text">
            Hides in {secondsLeft}s
          </span>
        </div>
        {expanded ? (
          <pre
            id={blockId}
            className="max-h-60 overflow-auto whitespace-pre-wrap bg-revealed p-2 type-mono text-foreground [overflow-wrap:anywhere]"
          >
            {state.value}
          </pre>
        ) : null}
      </div>
    );
  }

  return (
    <span className="flex h-6 w-full max-w-56 items-center border border-line bg-secret px-2">
      <span
        aria-hidden="true"
        className={cn("dither-50 dither-ink-muted h-2 w-24", state.s === "dissolving" && "q-dissolve")}
        onAnimationEnd={state.s === "dissolving" ? onDissolved : undefined}
      />
      <span className="sr-only">Hidden value of {secretKey}</span>
    </span>
  );
}

function ByCell({ item }: { item: SecretMetaItem }) {
  const a = item.updatedBy;
  if (a.type === "system") return <span className="type-caption text-foreground-3">system</span>;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <TruncatedText text={a.name} className="type-caption text-foreground-2" />
      {a.type === "token" ? <span className="shrink-0 type-mono-sm text-foreground-3">token</span> : null}
    </span>
  );
}

/**
 * One secret: key, value well, version, updated, by, and always-visible actions
 * (Show value, Copy, More). Below 768 the value and meta stack under the key and
 * Copy moves into More.
 */
export const SecretRow = React.memo(function SecretRow({
  item,
  desktop,
  register,
  onEdit,
  onHistory,
  onDelete,
}: {
  item: SecretMetaItem;
  desktop: boolean;
  register: (key: string, api: RowApi | null) => void;
  onEdit: (key: string) => void;
  onHistory: (key: string) => void;
  onDelete: (key: string) => void;
}) {
  const { announce } = useWorkspace();
  const blocked = useWritesBlocked();
  const reveal = useReveal(item.key);
  const [copied, setCopied] = React.useState(false);
  const loading = reveal.state.s === "loading";
  const showLoader = useDelayedFlag(loading);
  const pressed = reveal.state.s === "revealed" || reveal.state.s === "dissolving";

  React.useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = React.useCallback(async () => {
    try {
      await copyToClipboard(reveal.getValue);
      setCopied(true);
      announce(`Copied ${item.key}`);
    } catch {
      toast(`Couldn't copy ${item.key}. Show the value and copy it by hand.`);
    }
  }, [reveal.getValue, announce, item.key]);

  const { toggle } = reveal;
  React.useEffect(() => {
    register(item.key, { toggle, copy: () => void copy() });
    return () => register(item.key, null);
  }, [register, item.key, toggle, copy]);

  const value = (
    <MaskedValue
      secretKey={item.key}
      state={reveal.state}
      secondsLeft={reveal.secondsLeft}
      onDissolved={reveal.onDissolved}
      onRetry={() => void reveal.reveal()}
    />
  );

  return (
    <tr data-secret-key={item.key} className="group h-10 max-sm:h-14">
      <th
        scope="row"
        className="max-w-0 border-line border-b px-3 py-2 text-left align-middle font-normal group-hover:bg-hover"
      >
        <TruncatedText
          text={item.key}
          className="type-mono font-medium text-foreground max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere]"
        />
        {desktop ? null : (
          <div className="mt-1 flex flex-col gap-1">
            {value}
            <span className="truncate type-caption tabular-nums text-foreground-3" suppressHydrationWarning>
              v{item.version} · {relativeTime(item.updatedAt)} · {actorName(item.updatedBy)}
            </span>
          </div>
        )}
      </th>
      <td className="max-w-0 border-line border-b px-3 align-middle group-hover:bg-hover max-md:hidden">
        {desktop ? value : null}
      </td>
      <td className="border-line border-b px-3 align-middle type-mono-sm tabular-nums text-foreground-2 group-hover:bg-hover max-md:hidden">
        v{item.version}
      </td>
      <td className="border-line border-b px-3 align-middle whitespace-nowrap group-hover:bg-hover max-md:hidden">
        <RelativeTime
          iso={item.updatedAt}
          extra={`by ${actorName(item.updatedBy)}${item.updatedBy.type === "token" ? " (token)" : ""}`}
        />
      </td>
      {/* Stays in the DOM below 1280 at zero width so the fixed columns after it don't shift. */}
      <td className="max-w-40 border-line border-b px-3 align-middle group-hover:bg-hover max-md:hidden max-xl:px-0">
        <div className="max-xl:hidden">
          <ByCell item={item} />
        </div>
      </td>
      <td className="border-line border-b px-1 align-middle group-hover:bg-hover max-md:w-px">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            data-action="reveal"
            aria-pressed={pressed}
            aria-label={`${pressed ? "Hide" : "Show"} value of ${item.key}`}
            aria-keyshortcuts="r"
            aria-busy={loading || undefined}
            onClick={toggle}
          >
            {showLoader ? (
              <BlockLoader />
            ) : pressed ? (
              <EyeOffIcon strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <EyeIcon strokeWidth={1.5} aria-hidden="true" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="max-md:hidden"
            aria-label={copied ? `Copied ${item.key}` : `Copy value of ${item.key}`}
            aria-keyshortcuts="c"
            onClick={() => void copy()}
          >
            {copied ? (
              <CheckIcon strokeWidth={1.5} aria-hidden="true" className="q-check text-accent-text" />
            ) : (
              <CopyIcon strokeWidth={1.5} aria-hidden="true" />
            )}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`More actions for ${item.key}`}>
                <MoreHorizontalIcon strokeWidth={1.5} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {desktop ? null : <DropdownMenuItem onSelect={() => void copy()}>Copy value</DropdownMenuItem>}
              <DropdownMenuItem disabled={blocked} onSelect={() => onEdit(item.key)}>
                Edit value
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onHistory(item.key)}>Version history</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={blocked} onSelect={() => onDelete(item.key)}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </td>
    </tr>
  );
});
