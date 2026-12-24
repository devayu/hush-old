"use client";

import type { VercelLinkState, VercelTargetState } from "@hush/shared";
import { ChevronRightIcon } from "lucide-react";
import { Mark } from "@/components/q/mark";
import { RelativeTime } from "@/components/q/relative-time";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { DeployNote } from "./deploy-note";
import { TARGET_NAMES, useRefreshWhile } from "./target-state";

/** The target that most needs a look, so one line can speak for all of them. */
function worst(targets: VercelTargetState[]): VercelTargetState | undefined {
  const rank = (t: VercelTargetState) =>
    t.status === "failed" ? 0 : t.status === "paused" ? 1 : t.skipped.length > 0 ? 2 : t.status === "pending" ? 3 : 4;
  return [...targets].sort((a, b) => rank(a) - rank(b))[0];
}

/** Two or three words. The Vercel page has the reason and the way out. */
function ShortStatus({ target }: { target: VercelTargetState }) {
  const left = target.skipped.length;
  const problem =
    target.status === "failed"
      ? "Couldn’t send"
      : target.status === "paused"
        ? "Not connected"
        : target.status === "ok" && left > 0
          ? `${left} ${left === 1 ? "key" : "keys"} not sent`
          : null;
  return (
    <span className={problem ? "inline-flex items-center gap-2 text-warning-text" : "inline-flex items-center gap-2"}>
      <Mark kind={problem ? "hollow-warning" : target.status === "ok" ? "solid" : "muted"} />
      {problem ?? (target.status === "ok" ? "Up to date" : "Sending…")}
      {!problem && target.status === "ok" && target.syncedAt ? <RelativeTime iso={target.syncedAt} /> : null}
    </span>
  );
}

/** One line under a project's title: whether its secrets are in Vercel. The line opens the Vercel page. */
export function VercelLine({
  org,
  project,
  env,
  link,
  canManage,
}: {
  org: string;
  project: string;
  /** On an environment's page, only what that environment feeds. */
  env?: string;
  link: VercelLinkState | null;
  canManage: boolean;
}) {
  const targets = link?.targets.filter((t) => !env || t.env === env) ?? [];
  useRefreshWhile(targets.some((t) => t.status === "pending"));
  const shown = worst(targets);
  const calm = shown?.status === "ok" && shown.skipped.length === 0;
  return (
    <div className="flex min-w-0 items-center gap-x-4 max-[365px]:flex-wrap type-body text-foreground-3">
      <WorkspaceLink
        href={link ? `/${org}/vercel` : `/${org}/vercel?link=${encodeURIComponent(project)}`}
        className="group relative inline-flex min-w-0 items-center gap-x-2 whitespace-nowrap hover:text-foreground max-sm:min-h-8"
      >
        {!link ? (
          "Link to Vercel"
        ) : !shown ? (
          "Not sent to Vercel"
        ) : (
          <>
            {!env && calm ? "Vercel" : `Vercel ${TARGET_NAMES[shown.target].toLowerCase()}`}
            <ShortStatus target={shown} />
          </>
        )}
        <ChevronRightIcon aria-hidden="true" strokeWidth={1.5} className="size-4 shrink-0" />
      </WorkspaceLink>
      {link && canManage && targets.some((t) => t.target === "production") ? (
        <DeployNote org={org} link={link} short />
      ) : null}
    </div>
  );
}
