"use client";

import type { SecretMetaItem } from "@hush/shared";
import { CheckIcon, CopyIcon, EyeIcon, EyeOffIcon, MoreHorizontalIcon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { BlockLoader } from "@/components/q/block-loader";
import { useDelayedFlag } from "@/components/q/pending-label";
import { RelativeTime } from "@/components/q/relative-time";
import { SharedMark } from "@/components/q/shared-mark";
import { TruncatedText } from "@/components/q/truncated-text";
import { useCopied } from "@/components/q/use-copied";
import { useWritesBlocked } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { actorName, compactAge, valueLines } from "@/lib/secrets";
import { cn } from "@/lib/utils";
import { copyToClipboard, RevealCancelled, type RevealState, useReveal, useWorkspace } from "./reveal";

export type RowApi = { toggle: () => void; copy: () => void };

const COPIED_MS = 1500;

/** The value well: fixed-width 112px 4x4 Bayer veil while masked, solid zero-dither plate when revealed. */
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
      <div className="q-appear flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="relative flex h-6 min-w-0 flex-1 basis-32 items-center gap-2 overflow-hidden border border-warning/45 border-l-2 border-l-warning bg-revealed px-2">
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
            <span
              aria-hidden="true"
              className="q-reveal-timer pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] bg-warning/80"
            />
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
          <span className="inline-flex shrink-0 items-center whitespace-nowrap">
            <span aria-hidden="true" className="type-pixel-11 text-warning-text">
              {secondsLeft}S
            </span>
            <span className="sr-only">
              Hides in {secondsLeft} {secondsLeft === 1 ? "second" : "seconds"}
            </span>
          </span>
        </div>
        {expanded ? (
          <pre
            id={blockId}
            className="max-h-60 overflow-auto whitespace-pre-wrap border border-warning/45 border-l-2 border-l-warning bg-revealed p-2 type-mono text-foreground [overflow-wrap:anywhere]"
          >
            {state.value}
          </pre>
        ) : null}
      </div>
    );
  }

  return (
    <span className="inline-flex h-6 w-28 items-center justify-center border border-line bg-secret px-2">
      <span
        aria-hidden="true"
        className={cn("bayer-veil h-2.5 w-24", state.s === "dissolving" && "q-dissolve")}
        onAnimationEnd={state.s === "dissolving" ? onDissolved : undefined}
      />
      <span className="sr-only">Hidden value of {secretKey}</span>
    </span>
  );
}

/** The hidden value of one key with its Show and Copy buttons. The caller places both. */
export function useSecretValue(secretKey: string) {
  const { announce } = useWorkspace();
  const reveal = useReveal(secretKey);
  const [copied, setCopied] = useCopied(COPIED_MS);
  const [copying, setCopying] = React.useState(false);
  const loading = reveal.state.s === "loading";
  const showLoader = useDelayedFlag(loading);
  const pressed = reveal.state.s === "revealed" || reveal.state.s === "dissolving";
  const { toggle } = reveal;

  const copyValue = React.useCallback(async () => {
    if (copying) return;
    setCopying(true);
    setCopied(false);
    try {
      await copyToClipboard(reveal.getValue);
      setCopied(true);
      announce(`Copied ${secretKey}`);
    } catch (e) {
      if (e instanceof RevealCancelled) return;
      toast(`Couldn't copy ${secretKey}. Show the value and copy it by hand.`);
    } finally {
      setCopying(false);
    }
  }, [reveal.getValue, announce, secretKey, copying, setCopied]);
  const copy = React.useCallback(() => void copyValue(), [copyValue]);

  const value = (
    <MaskedValue
      secretKey={secretKey}
      state={reveal.state}
      secondsLeft={reveal.secondsLeft}
      onDissolved={reveal.onDissolved}
      onRetry={() => void reveal.reveal()}
    />
  );
  const buttons = (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="max-md:size-11"
        data-action="reveal"
        aria-pressed={pressed}
        aria-label={`${pressed ? "Hide" : "Show"} value of ${secretKey}`}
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
        className="max-md:size-11"
        aria-label={copied ? `Copied ${secretKey}` : `Copy value of ${secretKey}`}
        aria-keyshortcuts="c"
        aria-busy={copying || undefined}
        disabled={copying}
        onClick={copy}
      >
        {copying ? (
          <BlockLoader />
        ) : copied ? (
          <CheckIcon strokeWidth={1.5} aria-hidden="true" className="q-check text-accent-text" />
        ) : (
          <CopyIcon strokeWidth={1.5} aria-hidden="true" />
        )}
      </Button>
    </>
  );
  return { value, buttons, toggle, copy };
}

function ByCell({ item }: { item: SecretMetaItem }) {
  const a = item.updatedBy;
  if (a.type === "system") return <TruncatedText text={actorName(a)} className="type-caption text-foreground-3" />;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <TruncatedText text={a.name} className="type-caption text-foreground-2" />
      {a.type === "token" ? <span className="shrink-0 type-mono-sm text-foreground-3">token</span> : null}
    </span>
  );
}

/**
 * One secret: key, value well, version, updated, by, and always-visible actions
 * (Show value, Copy, More). Below 768 the value and meta stack under the key while
 * Show and Copy stay directly tappable with >=44px touch targets.
 */
export const SecretRow = React.memo(function SecretRow({
  item,
  desktop,
  arrived,
  leaving,
  register,
  onEdit,
  onHistory,
  onDelete,
  onUnlink,
}: {
  item: SecretMetaItem;
  desktop: boolean;
  /** Added or changed just now. */
  arrived: boolean;
  /** Deleted; the list without it is on its way. */
  leaving: boolean;
  register: (key: string, api: RowApi | null) => void;
  onEdit: (key: string) => void;
  onHistory: (key: string) => void;
  onDelete: (key: string) => void;
  onUnlink: (key: string) => void;
}) {
  const blocked = useWritesBlocked();
  const { value, buttons, toggle, copy } = useSecretValue(item.key);

  React.useEffect(() => {
    register(item.key, { toggle, copy });
    return () => register(item.key, null);
  }, [register, item.key, toggle, copy]);

  return (
    <tr
      data-secret-key={item.key}
      data-arrived={arrived || undefined}
      data-leaving={leaving || undefined}
      className="draft-row group h-row"
    >
      <th
        scope="row"
        className="max-w-0 border-line border-b px-pane py-1 text-left max-md:py-2 max-md:pr-1 align-middle font-normal transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover"
      >
        <span className="flex min-w-0 items-center gap-2">
          <TruncatedText
            text={item.key}
            className="type-mono font-medium text-foreground max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere]"
          />
          {item.shared ? <SharedMark name={item.key} source={item.shared} /> : null}
        </span>
        {desktop ? null : (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 has-[.bg-revealed]:grid has-[.bg-revealed]:grid-cols-[minmax(0,1fr)]">
            {value}
            <span
              className="min-w-0 flex-1 basis-12 truncate type-caption tabular-nums text-foreground-3"
              suppressHydrationWarning
            >
              v{item.version} · {compactAge(item.updatedAt)}
            </span>
          </div>
        )}
      </th>
      <td className="max-w-0 border-line border-b px-pane py-1 align-middle transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover max-md:hidden">
        {desktop ? value : null}
      </td>
      <td className="border-line border-b px-pane align-middle type-mono-sm tabular-nums text-foreground-2 transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover max-md:hidden">
        v{item.version}
      </td>
      <td className="border-line border-b px-pane align-middle whitespace-nowrap transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover max-md:hidden">
        <RelativeTime
          iso={item.updatedAt}
          extra={`by ${actorName(item.updatedBy)}${item.updatedBy.type === "token" ? " (token)" : ""}`}
        />
      </td>
      {/* Stays in the DOM below 1280 at zero width so the fixed columns after it don't shift. */}
      <td className="max-w-40 border-line border-b px-pane align-middle transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover max-md:hidden max-xl:px-0">
        <div className="max-xl:hidden">
          <ByCell item={item} />
        </div>
      </td>
      <td className="border-line border-b px-1 align-middle transition-colors duration-150 group-last:border-b-0 group-hover:bg-hover max-md:w-px">
        <div className="flex items-center justify-end gap-0.5 sm:gap-1">
          {buttons}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="max-md:size-11"
                aria-label={`More actions for ${item.key}`}
              >
                <MoreHorizontalIcon strokeWidth={1.5} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {item.shared ? (
                <>
                  <DropdownMenuItem onSelect={() => onEdit(item.key)}>Open shared key</DropdownMenuItem>
                  <DropdownMenuItem disabled={blocked} onSelect={() => onUnlink(item.key)}>
                    Unlink, keep the value
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuItem disabled={blocked} onSelect={() => onEdit(item.key)}>
                    Edit value
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onHistory(item.key)}>Version history</DropdownMenuItem>
                </>
              )}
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
