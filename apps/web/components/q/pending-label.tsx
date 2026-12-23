"use client";

import * as React from "react";
import { BlockLoader } from "./block-loader";

/** True once `active` has stayed true for `ms` (BlockLoader appears only after 150 ms pending). */
export function useDelayedFlag(active: boolean, ms = 150): boolean {
  const [on, setOn] = React.useState(false);
  React.useEffect(() => {
    if (!active) {
      setOn(false);
      return;
    }
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return on;
}

/**
 * Button label that swaps to "verb-ing…" while pending. Both labels share one
 * grid cell so the button width is locked to the wider of the two.
 */
export function PendingLabel({ pending, idle, busy }: { pending: boolean; idle: React.ReactNode; busy: string }) {
  const showLoader = useDelayedFlag(pending);
  return (
    <span className="inline-grid">
      <span
        className={
          pending
            ? "invisible col-start-1 row-start-1"
            : "col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
        }
        aria-hidden={pending || undefined}
      >
        {idle}
      </span>
      <span
        className={
          pending
            ? "col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
            : "invisible col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
        }
        aria-hidden={!pending || undefined}
      >
        {showLoader ? <BlockLoader /> : null}
        {busy}
      </span>
    </span>
  );
}
