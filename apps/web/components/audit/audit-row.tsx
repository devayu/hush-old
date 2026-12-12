"use client";

import type { AuditEvent } from "@hush/shared";
import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  CpuIcon,
  FilterIcon,
  KeyRoundIcon,
  ShieldAlertIcon,
  UserIcon,
} from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type AuditSeverity,
  actionLabel,
  actionSeverity,
  formatActor,
  formatFullTimestamp,
  formatTargetParts,
  formatTimeHMS,
  normalizeTokenPrefix,
  type TargetSegment,
  type TimezoneMode,
} from "./audit-helpers";

const TICK_COLOR: Record<AuditSeverity, string> = {
  write: "bg-accent",
  reveal: "bg-accent",
  destructive: "bg-destructive",
  neutral: "bg-frame",
};

function ActorIcon({ type }: { type: AuditEvent["actorType"] }) {
  if (type === "token") {
    return <KeyRoundIcon className="size-3.5 shrink-0 text-foreground-3" strokeWidth={1.5} aria-hidden="true" />;
  }
  if (type === "system") {
    return <CpuIcon className="size-3.5 shrink-0 text-foreground-3" strokeWidth={1.5} aria-hidden="true" />;
  }
  if (type === "anonymous") {
    return <ShieldAlertIcon className="size-3.5 shrink-0 text-foreground-3" strokeWidth={1.5} aria-hidden="true" />;
  }
  return <UserIcon className="size-3.5 shrink-0 text-foreground-3" strokeWidth={1.5} aria-hidden="true" />;
}

function TargetDisplay({ parts, className }: { parts: TargetSegment[]; className?: string }) {
  if (parts.length === 0) {
    return <span className={cn("type-mono-sm text-foreground-3", className)}>-</span>;
  }
  const lastKind = parts[parts.length - 1]?.kind;
  return (
    <span className={cn("min-w-0 truncate type-mono-sm", className)}>
      {parts.map((part, idx) => {
        const isLast = part.kind === lastKind;
        return (
          <React.Fragment key={part.kind}>
            {idx > 0 ? <span className="mx-1 text-foreground-3">/</span> : null}
            <span className={isLast ? "text-foreground" : "text-foreground-2"}>{part.value}</span>
          </React.Fragment>
        );
      })}
    </span>
  );
}

function FieldRow({
  label,
  value,
  mono = true,
  spanFull = false,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
  spanFull?: boolean;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", spanFull && "md:col-span-2")}>
      <dt className="type-mono-sm text-foreground-3">{label}</dt>
      <dd
        className={cn(
          "min-w-0 break-words",
          mono ? "type-mono-sm" : "type-body",
          value === null ? "text-foreground-3" : "text-foreground",
        )}
      >
        {value ?? "null"}
      </dd>
    </div>
  );
}

export type AuditRowProps = {
  event: AuditEvent;
  tz: TimezoneMode;
  expanded: boolean;
  isFirstInDay: boolean;
  isLastInDay: boolean;
  activeQuickFilter: string;
  onToggle: () => void;
  onFilterRequestId: (requestId: string) => void;
  registerButton: (el: HTMLButtonElement | null) => void;
};

export function AuditRow({
  event,
  tz,
  expanded,
  isFirstInDay,
  isLastInDay,
  activeQuickFilter,
  onToggle,
  onFilterRequestId,
  registerButton,
}: AuditRowProps) {
  const [copiedField, setCopiedField] = React.useState<"requestId" | "json" | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const severity = actionSeverity(event);
  const label = actionLabel(event.action);
  const actor = formatActor(event);
  const targetParts = formatTargetParts(event);
  const timeHMS = formatTimeHMS(event.at, tz);
  const panelId = `audit-inspector-${event.id}`;

  const isFilteredByThisRequest =
    Boolean(event.requestId) && activeQuickFilter.trim().toLowerCase() === (event.requestId ?? "").toLowerCase();

  const copyText = async (field: "requestId" | "json", text: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      toast(successMessage);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedField(null), 1600);
    } catch {
      toast("Could not copy to clipboard.");
    }
  };

  const formattedMetadata = React.useMemo(() => {
    if (event.metadata === null) return "null";
    try {
      return JSON.stringify(event.metadata, null, 2);
    } catch {
      return String(event.metadata);
    }
  }, [event.metadata]);

  const tokenPrefixDisplay = normalizeTokenPrefix(event.actorTokenPrefix);

  return (
    <div
      data-audit-row={event.id}
      className={cn("border-line border-b last:border-b-0", isFilteredByThisRequest && "bg-warning-subtle/30")}
    >
      <button
        ref={registerButton}
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={panelId}
        data-active={expanded || undefined}
        className={cn(
          "draft-row group relative block w-full text-left transition-[background-color] duration-150 hover:bg-hover focus-visible:outline-offset-[-2px]",
          expanded && "bg-hover/70",
        )}
      >
        {/* Desktop row */}
        <span className="hidden min-h-9 grid-cols-[20px_70px_108px_minmax(150px,1fr)_minmax(150px,1.2fr)_116px_18px] items-center gap-3 px-3 py-1.5 md:grid">
          <span className="relative flex h-full min-h-6 items-center justify-center self-stretch" aria-hidden="true">
            <span
              className={cn(
                "absolute left-1/2 w-px -translate-x-1/2 bg-line",
                isFirstInDay && isLastInDay && !expanded
                  ? "top-1/2 bottom-1/2"
                  : isFirstInDay
                    ? "top-1/2 -bottom-1.5"
                    : isLastInDay && !expanded
                      ? "-top-1.5 bottom-1/2"
                      : "-inset-y-1.5",
              )}
            />
            <span className={cn("relative z-10 size-1 rounded-none", TICK_COLOR[severity])} />
          </span>

          <span className="type-caption tabular-nums text-foreground-2">{timeHMS}</span>

          <span className="flex min-w-0 items-center">
            <span
              className={cn(
                "inline-flex max-w-full shrink-0 items-center type-label",
                severity === "destructive" ? "text-destructive-text" : "text-foreground-2",
              )}
            >
              {label}
            </span>
          </span>

          <span className="flex min-w-0 items-center gap-1.5">
            <ActorIcon type={event.actorType} />
            <span className="truncate type-body text-foreground">{actor.primary}</span>
            {actor.tokenPrefix ? (
              <span className="shrink-0 type-mono-sm text-foreground-3">({actor.tokenPrefix})</span>
            ) : null}
          </span>

          <TargetDisplay parts={targetParts} />

          <span className="truncate text-right type-caption tabular-nums text-foreground-3">{event.ip ?? "-"}</span>

          <span className="flex items-center justify-end text-foreground-3">
            <ChevronRightIcon
              className={cn("size-4 transition-transform duration-150", expanded && "rotate-90 text-foreground")}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </span>
        </span>

        {/* Mobile stacked card (>=44px touch target) */}
        <span className="flex min-h-11 items-stretch gap-2.5 px-3 py-3 md:hidden">
          <span className="relative flex w-3 shrink-0 items-start justify-center pt-2" aria-hidden="true">
            <span
              className={cn(
                "absolute left-1/2 w-px -translate-x-1/2 bg-line",
                isFirstInDay && isLastInDay && !expanded
                  ? "top-2.5 bottom-auto h-0"
                  : isFirstInDay
                    ? "top-2.5 -bottom-3"
                    : isLastInDay && !expanded
                      ? "-top-3 h-5.5"
                      : "-inset-y-3",
              )}
            />
            <span className={cn("relative z-10 size-1 rounded-none", TICK_COLOR[severity])} />
          </span>

          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  "inline-flex max-w-full shrink-0 items-center type-label",
                  severity === "destructive" ? "text-destructive-text" : "text-foreground-2",
                )}
              >
                {label}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="type-caption tabular-nums text-foreground-2">{timeHMS}</span>
                <ChevronRightIcon
                  className={cn(
                    "size-4 text-foreground-3 transition-transform duration-150",
                    expanded && "rotate-90 text-foreground",
                  )}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </span>
            </span>

            {targetParts.length > 0 ? (
              <TargetDisplay parts={targetParts} className="whitespace-normal break-all" />
            ) : null}

            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="flex min-w-0 items-center gap-1.5">
                <ActorIcon type={event.actorType} />
                <span className="truncate type-caption text-foreground-2">{actor.primary}</span>
                {actor.tokenPrefix ? (
                  <span className="shrink-0 type-mono-sm text-foreground-3">({actor.tokenPrefix})</span>
                ) : null}
              </span>
              {event.ip ? (
                <span className="shrink-0 type-caption tabular-nums text-foreground-3">{event.ip}</span>
              ) : null}
            </span>
          </span>
        </span>
      </button>

      {expanded ? (
        <section
          id={panelId}
          aria-label={`Inspector for ${event.action}`}
          className="q-panel-in border-line border-t bg-surface px-4 py-4 sm:px-5"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-line border-b pb-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="type-pixel-11 text-foreground-3">PAYLOAD INSPECTOR</span>
              <span className="text-foreground-3" aria-hidden="true">
                ·
              </span>
              <span className="type-mono-sm text-foreground">{event.action}</span>
              <span className="text-foreground-3" aria-hidden="true">
                ·
              </span>
              <span className="type-caption tabular-nums text-foreground-2">{formatFullTimestamp(event.at, tz)}</span>
            </div>

            <Button
              variant="secondary"
              size="default"
              onClick={() => void copyText("json", JSON.stringify(event, null, 2), "Copied event JSON.")}
            >
              {copiedField === "json" ? (
                <CheckIcon className="q-check size-3.5 text-accent-text" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <CopyIcon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              )}
              <span>{copiedField === "json" ? "Copied JSON" : "Copy JSON"}</span>
            </Button>
          </div>

          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5 md:col-span-2">
              <dt className="type-mono-sm text-foreground-3">requestId</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "min-w-0 break-all type-mono-sm",
                    event.requestId ? "text-foreground" : "text-foreground-3",
                  )}
                >
                  {event.requestId ?? "null"}
                </span>
                {event.requestId ? (
                  <span className="flex flex-wrap items-center gap-3">
                    <Button
                      variant="secondary"
                      size="default"
                      onClick={() => {
                        if (event.requestId) {
                          void copyText("requestId", event.requestId, "Copied requestId.");
                        }
                      }}
                    >
                      {copiedField === "requestId" ? (
                        <CheckIcon
                          className="q-check size-3.5 text-accent-text"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : (
                        <CopyIcon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                      )}
                      <span>{copiedField === "requestId" ? "Copied" : "Copy"}</span>
                    </Button>
                    <Button
                      variant={isFilteredByThisRequest ? "primary" : "secondary"}
                      size="default"
                      onClick={() => {
                        if (event.requestId) {
                          onFilterRequestId(isFilteredByThisRequest ? "" : event.requestId);
                        }
                      }}
                    >
                      <FilterIcon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                      <span>{isFilteredByThisRequest ? "Filtered" : "Filter"}</span>
                    </Button>
                  </span>
                ) : null}
              </dd>
            </div>

            <FieldRow label="id" value={event.id} />
            <FieldRow label="at" value={event.at} />
            <FieldRow label="action" value={event.action} />
            <FieldRow label="group" value={event.group} />
            <FieldRow label="actorType" value={event.actorType} />
            <FieldRow label="actorName" value={event.actorName} />
            <FieldRow label="actorTokenPrefix" value={tokenPrefixDisplay} />
            <FieldRow label="ip" value={event.ip} />
            <FieldRow label="projectSlug" value={event.projectSlug} />
            <FieldRow label="environmentSlug" value={event.environmentSlug} />
            <FieldRow label="secretKey" value={event.secretKey} />
            <FieldRow label="userAgent" value={event.userAgent} spanFull />

            <div className="flex min-w-0 flex-col gap-1 md:col-span-2">
              <dt className="type-mono-sm text-foreground-3">metadata</dt>
              <dd className="min-w-0">
                <pre className="max-h-64 overflow-auto bg-secret p-3 type-mono-sm text-foreground">
                  {formattedMetadata}
                </pre>
              </dd>
            </div>
          </dl>
        </section>
      ) : null}
    </div>
  );
}
