import type { ProjectEnvStat } from "@hush/shared";
import { ViewTransition } from "react";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { envCellState } from "@/lib/format";
import { TruncatedText } from "./truncated-text";

/** Each bar compares the environment's filled keys with the project's union of keys. */
export function EnvStrip({ envs, org, project }: { envs: ProjectEnvStat[]; org: string; project: string }) {
  return (
    <span className="-mx-2 flex min-w-0 flex-col gap-0.5">
      {[...envs]
        .sort((a, b) => a.position - b.position)
        .map((env) => {
          const total = env.secretCount + env.missingCount;
          const state = envCellState(env);
          return (
            <WorkspaceLink
              key={env.slug}
              href={`/${org}/${project}/${env.slug}`}
              className="relative z-10 grid min-h-10 min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_auto] items-center gap-3 p-2 max-sm:min-h-11 transition-colors hover:bg-hover hover:text-accent-text focus-visible:bg-hover"
            >
              <ViewTransition name={`environment-${project}_${env.slug}`} default="none" share="hush-move">
                <TruncatedText text={env.slug} className="w-fit max-w-full type-label" />
              </ViewTransition>
              <span className="order-last min-w-9 text-right type-caption tabular-nums text-foreground-3">
                <span aria-hidden="true">
                  {env.secretCount}/{total}
                </span>
                <span className="sr-only">
                  {env.secretCount} of {total} keys set, {env.missingCount} missing
                </span>
              </span>
              <span aria-hidden="true" className="flex h-2 bg-surface">
                <span
                  className="coverage-fill bg-primary"
                  style={{ width: total ? `${(env.secretCount / total) * 100}%` : 0 }}
                />
                {state === "missing" && <span className="dither-50 dither-ink-muted flex-1" />}
              </span>
            </WorkspaceLink>
          );
        })}
    </span>
  );
}
