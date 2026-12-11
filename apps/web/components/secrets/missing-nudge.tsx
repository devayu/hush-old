"use client";

import * as React from "react";
import { Mark } from "@/components/q/mark";
import { GuardedButton } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { missingSentence, plural } from "@/lib/secrets";

/** Warning plate (no border) with a hollow mark: what this env lacks that other envs have, and a way to fill it (never by copying values). */
export function MissingNudge({
  env,
  keys,
  onFill,
  onCopyFrom,
}: {
  env: string;
  keys: string[];
  onFill: () => void;
  /** Shown only when the env has no secrets at all. */
  onCopyFrom?: () => void;
}) {
  return (
    <section
      aria-label={`${env} is missing keys`}
      className="flex items-center gap-4 bg-warning-subtle px-4 py-3 max-sm:flex-col max-sm:items-stretch"
    >
      <p className="flex min-w-0 flex-1 items-baseline gap-3 type-body text-foreground text-pretty [overflow-wrap:anywhere]">
        <Mark kind="hollow-warning" className="self-center" />
        <span className="min-w-0">{missingSentence(env, keys)}</span>
      </p>
      <div className="flex shrink-0 gap-2 max-sm:flex-col">
        <GuardedButton variant="secondary" onClick={onFill}>
          Fill missing
        </GuardedButton>
        {onCopyFrom ? (
          <GuardedButton variant="ghost" onClick={onCopyFrom}>
            Copy from another environment
          </GuardedButton>
        ) : null}
      </div>
    </section>
  );
}

const NUDGE_LIMIT = 3;

/** At most three nudges, then "Show 2 more environments". */
export function MissingNudges({
  items,
  onFill,
  onCopyFrom,
}: {
  items: { env: string; keys: string[]; empty: boolean }[];
  onFill: (env: string) => void;
  onCopyFrom: (env: string) => void;
}) {
  const [all, setAll] = React.useState(false);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, NUDGE_LIMIT);
  const hidden = items.length - shown.length;
  return (
    <div className="flex flex-col gap-2">
      {shown.map((it) => (
        <MissingNudge
          key={it.env}
          env={it.env}
          keys={it.keys}
          onFill={() => onFill(it.env)}
          onCopyFrom={it.empty ? () => onCopyFrom(it.env) : undefined}
        />
      ))}
      {hidden > 0 ? (
        <Button variant="ghost" className="w-fit" onClick={() => setAll(true)}>
          Show {plural(hidden, "more environment", "more environments")}
        </Button>
      ) : null}
    </div>
  );
}
