"use client";

import type { VercelDeployState, VercelLinkState } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { checkVercelDeployAction, redeployVercelAction } from "@/app/(app)/[org]/vercel/actions";
import { Mark } from "@/components/q/mark";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { cn } from "@/lib/utils";

const POLL_MS = 5000;
/** Ten minutes. A longer build shows up when the page is opened again. */
const POLLS = 120;

const TEXT: Record<Exclude<VercelDeployState, "live">, string> = {
  stale: "Your site doesn't use the latest values yet.",
  building: "Vercel is deploying…",
  failed: "The last production deploy failed, so your site keeps its old values.",
  none: "Not deployed yet. The first deploy gets these values.",
};

const SHORT: typeof TEXT = {
  stale: "Not live yet",
  building: "Deploying…",
  failed: "Last deploy failed",
  none: "Not deployed yet",
};

/** Shown for as long as the live site is older than what hush sent. `short` keeps it on one line. */
export function DeployNote({ org, link, short = false }: { org: string; link: VercelLinkState; short?: boolean }) {
  const { project } = link;
  const router = useRouter();
  const fail = useActionFailure();
  const [state, setState] = React.useState<VercelDeployState | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const target = link.targets.find((t) => t.target === "production");
  const since = target?.status === "ok" ? target.undeployedSince : null;

  const check = React.useCallback(async () => {
    // Only a hint. When Vercel does not answer, the page is still right without it.
    const res = await checkVercelDeployAction(org, project).catch(() => null);
    if (res?.ok) setState(res.data.state);
    return res?.ok ? res.data.state : null;
  }, [org, project]);

  React.useEffect(() => {
    setState(null);
    setError(null);
    if (!since) return;
    void check().then((now) => {
      if (now === "live") router.refresh();
    });
  }, [since, check, router]);

  React.useEffect(() => {
    if (state !== "building") return;
    let left = POLLS;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking || document.visibilityState !== "visible") return;
      if (--left === 0) clearInterval(timer);
      asking = true;
      const now = await check();
      asking = false;
      if (now !== "live") return;
      toast(`${project} is live with the latest values.`);
      router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [state, check, project, router]);

  async function redeploy() {
    if (starting) return;
    setStarting(true);
    setError(null);
    const res = await redeployVercelAction(org, project).catch(() => null);
    setStarting(false);
    if (res?.ok) {
      setState(res.data.state);
      if (res.data.state === "live") router.refresh();
    } else if (!res) fail("network");
    else if (!fail(res.error)) setError(res.error.message);
  }

  // The line has no room for a second one, so what went wrong goes to a toast.
  React.useEffect(() => {
    if (short && error) toast(error);
  }, [short, error]);

  if (!since || !state || state === "live") return null;
  const button =
    state === "stale" || state === "failed" ? (
      <GuardedButton
        variant="ghost"
        className={cn(
          "-mx-2 px-2 text-accent-text",
          short && "relative max-sm:h-8 max-sm:after:absolute max-sm:after:-inset-y-1.5 max-sm:after:inset-x-0",
        )}
        aria-label={`Redeploy ${project}`}
        aria-busy={starting}
        disabled={starting}
        onClick={() => void redeploy()}
      >
        <PendingLabel pending={starting} idle="Redeploy" busy="Starting…" />
      </GuardedButton>
    ) : null;
  if (short) {
    return (
      <div className="flex shrink-0 items-center gap-x-3 whitespace-nowrap">
        <p role="status" className={cn("inline-flex items-center gap-2", button && "max-sm:sr-only")}>
          <Mark kind={state === "failed" ? "hollow-warning" : "muted"} />
          {SHORT[state]}
        </p>
        {button}
      </div>
    );
  }
  return (
    <div className="grid gap-1 type-body text-foreground-2">
      <div className="flex flex-wrap items-center gap-x-3">
        <p role="status" className="inline-flex min-w-0 items-center gap-2 text-pretty">
          <Mark kind={state === "failed" ? "hollow-warning" : "muted"} />
          {TEXT[state]}
        </p>
        {button}
      </div>
      <p role="alert" className="text-pretty text-warning-text empty:hidden">
        {error}
      </p>
    </div>
  );
}
