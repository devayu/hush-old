"use client";

import type { VercelTarget, VercelTargetState } from "@hush/shared";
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

/** Reads the page again while hush is still sending, for half a minute at most. */
export function useRefreshWhile(pending: boolean) {
  const router = useRouter();
  React.useEffect(() => {
    if (!pending) return;
    let left = POLLS;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
      if (--left === 0) clearInterval(timer);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending, router]);
}

/** "Up to date 2 min ago", "Sending" or what went wrong. */
export function TargetStatus({ target }: { target: VercelTargetState }) {
  if (target.status === "ok") {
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
