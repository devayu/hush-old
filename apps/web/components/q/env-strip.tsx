import type { ProjectEnvStat } from "@quickie/shared";
import { envCellState } from "@/lib/format";
import { cn } from "@/lib/utils";

function describe(env: ProjectEnvStat): string {
  const s = envCellState(env);
  if (s === "missing") return `${env.slug} missing ${env.missingCount}`;
  if (s === "empty") return `${env.slug} has no secrets`;
  return `${env.slug} all set`;
}

/**
 * One 12x12 cell per environment in position order. Solid foreground-2 = complete,
 * 50% dither = missing keys (from the server's missingCount), hollow frame = no secrets.
 */
export function EnvStrip({ envs, className }: { envs: ProjectEnvStat[]; className?: string }) {
  const ordered = [...envs].sort((a, b) => a.position - b.position);
  return (
    <span role="img" aria-label={ordered.map(describe).join(", ")} className={cn("inline-flex gap-1", className)}>
      {ordered.map((env) => {
        const s = envCellState(env);
        return (
          <span
            key={env.slug}
            aria-hidden="true"
            className={cn(
              "inline-block size-3 shrink-0",
              s === "set" && "bg-foreground-2",
              s === "missing" && "dither-50",
              s === "empty" && "border border-frame",
            )}
          />
        );
      })}
    </span>
  );
}
