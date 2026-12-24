"use client";

import type { VercelSkippedKey, VercelTarget, VercelTargetState } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Mark } from "@/components/q/mark";
import { RelativeTime } from "@/components/q/relative-time";

export const TARGET_NAMES: Record<VercelTarget, string> = {
  production: "Production",
  preview: "Preview",
  development: "Development",
};

const POLL_MS = 2500;
const POLLS = 12;

/** Reads the page again while something is still on its way, for half a minute unless told otherwise. */
export function useRefreshWhile(pending: boolean, polls = POLLS) {
  const router = useRouter();
  React.useEffect(() => {
    if (!pending) return;
    let left = polls;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
      if (--left === 0) clearInterval(timer);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending, polls, router]);
}

const SHOWN_KEYS = 8;

/** With a `note` there is something to do about each key, so all are named. */
export function KeyList({ label, keys, note }: { label: string; keys: string[]; note?: string }) {
  if (keys.length === 0) return null;
  const shown = note ? keys : keys.slice(0, SHOWN_KEYS);
  return (
    <p className="[overflow-wrap:anywhere]">
      {label}: <span className="type-mono-sm">{shown.join(", ")}</span>
      {keys.length > shown.length ? ` and ${keys.length - shown.length} more` : null}
      {note ? `. ${note}` : null}
    </p>
  );
}

/** Keys hush did not send, one line for each reason. */
export function SkippedKeys({ label, skipped }: { label: string; skipped: VercelSkippedKey[] }) {
  return [...new Set(skipped.map((s) => s.reason))].map((reason) => (
    <KeyList
      key={reason}
      label={label}
      keys={skipped.filter((s) => s.reason === reason).map((s) => s.key)}
      note={reason}
    />
  ));
}

/** "Up to date 2 min ago", "Sending" or what went wrong. */
export function TargetStatus({ target }: { target: VercelTargetState }) {
  if (target.status === "ok") {
    const left = target.skipped.length;
    if (left > 0) {
      return (
        <span className="inline-flex items-center gap-2 text-warning-text">
          <Mark kind="hollow-warning" />
          {left === 1 ? "1 key not sent" : `${left} keys not sent`}
        </span>
      );
    }
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2 text-foreground-2">
        <Mark kind="solid" />
        Up to date
        {target.syncedAt ? <RelativeTime iso={target.syncedAt} /> : null}
      </span>
    );
  }
  if (target.status === "paused") {
    return (
      <span className="inline-flex items-center gap-2 text-warning-text">
        <Mark kind="hollow-warning" />
        Waiting for Vercel to be connected
      </span>
    );
  }
  if (target.status === "failed") {
    return (
      <span className="inline-flex items-baseline gap-2 text-warning-text">
        <Mark kind="hollow-warning" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{target.error} hush will try again.</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-foreground-2">
      <Mark kind="muted" />
      Sending…
    </span>
  );
}
