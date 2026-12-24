import type { ProjectEnvStat } from "@hush/shared";
import { ViewTransition } from "react";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { envCellState } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TruncatedText } from "./truncated-text";

/** Filled keys against all of the project's keys: solid is set, dithered is missing. */
export function CoverageBar({ set, missing, className }: { set: number; missing: number; className?: string }) {
  const total = set + missing;
  return (
    <span aria-hidden="true" className={cn("flex h-1.5 bg-surface", className)}>
      <span className="coverage-fill bg-primary" style={{ width: total ? `${(set / total) * 100}%` : 0 }} />
      {missing > 0 && <span className="dither-50 dither-ink-muted flex-1" />}
    </span>
  );
}

/** One link per environment, side by side, so a card stays two lines tall however many keys there are. */
export function EnvStrip({ envs, org, project }: { envs: ProjectEnvStat[]; org: string; project: string }) {
  return (
    <span className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))]">
      {[...envs]
        .sort((a, b) => a.position - b.position)
        .map((env) => {
          const total = env.secretCount + env.missingCount;
          return (
            <WorkspaceLink
              key={env.slug}
              href={`/${org}/${project}/${env.slug}`}
              data-state={envCellState(env)}
              className="group/env relative z-10 flex min-h-11 min-w-0 flex-col justify-center gap-1.5 px-2 transition-colors hover:bg-hover hover:text-accent-text focus-visible:bg-hover"
            >
              <span className="flex min-w-0 items-baseline justify-between gap-2">
                <ViewTransition name={`environment-${project}_${env.slug}`} default="none" share="hush-move">
                  <TruncatedText text={env.slug} className="type-label leading-4" />
                </ViewTransition>
                <span className="shrink-0 type-caption tabular-nums text-foreground-3 group-data-[state=missing]/env:text-foreground">
                  <span aria-hidden="true">
                    {env.secretCount}/{total}
                  </span>
                  <span className="sr-only">
                    {env.secretCount} of {total} keys set, {env.missingCount} missing
                  </span>
                </span>
              </span>
              <CoverageBar set={env.secretCount} missing={env.missingCount} />
            </WorkspaceLink>
          );
        })}
    </span>
  );
}
