"use client";

import type { VercelLinkState } from "@hush/shared";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { DeployNote } from "./deploy-note";
import { TARGET_NAMES, TargetStatus, useRefreshWhile } from "./target-state";

const linkClass = "relative type-body-strong text-accent-text hover:underline max-sm:py-1";

/** One line on a project's pages: where its secrets go in Vercel, and whether they are there. */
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
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 type-body">
      {targets.map((t) => (
        <span key={t.target} className="inline-flex flex-wrap items-center gap-x-2">
          <span className="text-foreground-3">
            Vercel {TARGET_NAMES[t.target].toLowerCase()}
            {env ? null : (
              <>
                {" "}
                from <span className="type-mono-sm">{t.env}</span>
              </>
            )}
          </span>
          <TargetStatus target={t} />
        </span>
      ))}
      {link && canManage && targets.some((t) => t.target === "production") ? (
        <DeployNote org={org} link={link} />
      ) : null}
      {link && targets.length === 0 ? <span className="text-foreground-3">Not sent to Vercel</span> : null}
      <WorkspaceLink
        href={link ? `/${org}/vercel` : `/${org}/vercel?link=${encodeURIComponent(project)}`}
        className={linkClass}
      >
        {link ? "Vercel settings" : "Link to Vercel"}
      </WorkspaceLink>
    </div>
  );
}
