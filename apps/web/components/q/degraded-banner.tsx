"use client";

import { Button } from "@/components/ui/button";
import { BlockLoader } from "./block-loader";
import { useHealth } from "./health-provider";

const COPY = {
  down: "The hush API is not responding. Secrets can't be loaded or changed until it's back. Checking again every few seconds.",
  degraded: "The API is running but can't decrypt secrets. Reads and writes are blocked until the key check passes.",
} as const;

/** Sticky architectural banner at the top of the main area while the API is not ok. */
export function DegradedBanner() {
  const h = useHealth();
  if (h.status !== "down" && h.status !== "degraded") return null;
  return (
    <section className="draft-frame draft-frame-warn sticky top-4 z-20 mb-7 bg-chrome" aria-label="API status">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 border-l-warning bg-warning-subtle px-5 py-3 max-md:px-4">
        <p className="min-w-0 flex-1 basis-80 type-body text-foreground text-pretty">{COPY[h.status]}</p>
        <Button variant="secondary" onClick={() => void h.recheck()} disabled={h.checking} aria-busy={h.checking}>
          {h.checking ? (
            <>
              <BlockLoader />
              Checking…
            </>
          ) : (
            "Retry now"
          )}
        </Button>
      </div>
    </section>
  );
}
