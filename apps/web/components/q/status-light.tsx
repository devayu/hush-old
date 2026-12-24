"use client";

import { cn } from "@/lib/utils";
import { useHealth } from "./health-provider";

const SLOW_MS = 1500;

function formatLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

function useStatusCaption(): { caption: string; kind: "ok" | "slow" | "kek" | "down" | "unknown" } {
  const h = useHealth();
  if (h.status === "down") return { caption: "API unreachable", kind: "down" };
  if (h.status === "degraded") return { caption: "API can't decrypt", kind: "kek" };
  if (h.status === "ok" && h.latencyMs !== null) {
    return h.latencyMs > SLOW_MS
      ? { caption: `API slow · ${formatLatency(h.latencyMs)}`, kind: "slow" }
      : { caption: `API · ${formatLatency(h.latencyMs)}`, kind: "ok" };
  }
  return { caption: "API", kind: "unknown" };
}

/** 8x8 square. Solid accent = OK/slow; 50% warning dither = key check failed; hollow destructive = unreachable. Never pulses. */
function StatusSquare({ kind }: { kind: ReturnType<typeof useStatusCaption>["kind"] }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0",
        (kind === "ok" || kind === "slow") && "bg-accent",
        kind === "kek" && "dither-50 dither-ink-warning",
        kind === "down" && "border border-destructive",
        kind === "unknown" && "border border-frame",
      )}
    />
  );
}

/** The light plus a caption; the caption carries the state, never colour alone. The banner announces trouble. */
export function StatusLight({ className }: { className?: string }) {
  const { caption, kind } = useStatusCaption();
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <StatusSquare kind={kind} />
      <span className="type-caption tabular-nums whitespace-nowrap text-foreground-3">{caption}</span>
    </span>
  );
}
