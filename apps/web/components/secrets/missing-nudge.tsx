"use client";

import { ChevronDownIcon } from "lucide-react";
import * as React from "react";
import { GuardedButton } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/secrets";

/** Missing keys are flagged with the same dither as the project coverage bars. */
function MissingRow({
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
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 max-sm:justify-end"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5 max-sm:basis-full">
        <span aria-hidden="true" className="dither-50 dither-ink-muted size-3 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="truncate type-body-strong">{env}</span>
            <span className="type-label text-foreground-2">{plural(keys.length, "key", "keys")} missing</span>
          </span>
          <span className="hidden truncate type-mono-sm text-foreground-3 md:block">
            {keys.slice(0, 3).join(", ")}
            {keys.length > 3 && ` +${keys.length - 3} more`}
          </span>
        </div>
      </div>
      {onCopyFrom && (
        <GuardedButton
          variant="ghost"
          className="px-0 type-label text-foreground-2 underline decoration-frame underline-offset-4"
          onClick={onCopyFrom}
          aria-label={`Copy from another environment into ${env}`}
        >
          Copy from another env
        </GuardedButton>
      )}
      <GuardedButton variant="secondary" onClick={onFill} aria-label={`Fill missing keys in ${env}`}>
        Fill missing
      </GuardedButton>
    </section>
  );
}

export function MissingNudge(props: React.ComponentProps<typeof MissingRow>) {
  return (
    <div className="optical-pane">
      <MissingRow {...props} />
    </div>
  );
}

/** Keep the grid visible until the user asks for bulk actions. */
export function MissingNudges({
  items,
  onFill,
  onCopyFrom,
  totalKeys,
}: {
  items: { env: string; keys: string[]; empty: boolean }[];
  onFill: (env: string) => void;
  onCopyFrom: (env: string) => void;
  totalKeys: number;
}) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const total = items.reduce((count, item) => count + item.keys.length, 0);
  if (!total) return <span className="type-label text-foreground-2">{plural(totalKeys, "key", "keys")}</span>;
  return (
    <>
      <Button
        variant="ghost"
        className="-ml-2 px-2 type-label max-sm:h-11"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true" className="dither-50 size-3" />
        {total} missing
        <ChevronDownIcon
          aria-hidden="true"
          className="motion-safe:transition-transform"
          style={{ transform: open ? "rotate(180deg)" : undefined }}
        />
      </Button>
      <div id={id} hidden={!open} className="order-last basis-full bg-surface">
        {open && (
          <div className="q-panel-in divide-y divide-line">
            {items.map((item) => (
              <MissingRow
                key={item.env}
                env={item.env}
                keys={item.keys}
                onFill={() => onFill(item.env)}
                onCopyFrom={item.empty ? () => onCopyFrom(item.env) : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
