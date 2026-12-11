"use client";

import { Button } from "@/components/ui/button";
import { BlockLoader } from "./block-loader";
import { useHealth } from "./health-provider";

const COPY = {
  down: "The quickie API is not responding. Secrets can't be loaded or changed until it's back. Checking again in 30 s.",
  degraded: "The API is running but can't decrypt secrets. Reads and writes are blocked until the key check passes.",
} as const;

/** Sticky banner at the top of the main area while the API is not ok. Solid plate, 1px warning frame. */
export function DegradedBanner() {
  const h = useHealth();
  if (h.status !== "down" && h.status !== "degraded") return null;
  return (
    <section className="sticky top-0 z-20 border border-warning bg-warning-subtle" aria-label="API status">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-8 py-3 max-lg:px-6 max-md:px-4">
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
