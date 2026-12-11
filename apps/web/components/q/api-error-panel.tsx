"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { BlockLoader } from "./block-loader";
import { DitherBand } from "./dither";
import { useHealth } from "./health-provider";
import { PixelHeading } from "./pixel-heading";

const READINGS = {
  unreachable: {
    title: "API unreachable",
    body: "The quickie API is not responding. Secrets can't be loaded or changed until it's back.",
  },
  locked: {
    title: "Secrets are locked",
    body: "The API is running but can't decrypt secrets. Reads and writes are blocked until the key check passes.",
  },
} as const;

/**
 * Route-segment error inside the shell, never a white screen. Reads health, not
 * the error message: a degraded API (key check failed) shows the `locked` reading.
 */
export function ApiErrorPanel({ reset }: { reset: () => void }) {
  const router = useRouter();
  const { recheck, status } = useHealth();
  const reading = READINGS[status === "degraded" ? "locked" : "unreachable"];
  const [pending, startTransition] = useTransition();

  // A failed load counts as a failed action: check health right away.
  useEffect(() => {
    void recheck();
  }, [recheck]);

  return (
    <section className="border border-frame bg-surface">
      <DitherBand />
      <div className="flex flex-col items-start gap-4 p-8 max-sm:p-4">
        <PixelHeading size={22} as="h1">
          {reading.title}
        </PixelHeading>
        <p className="max-w-prose type-body text-foreground-2 text-pretty">{reading.body}</p>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() =>
            startTransition(() => {
              router.refresh();
              reset();
            })
          }
        >
          {pending ? (
            <>
              <BlockLoader />
              Retrying…
            </>
          ) : (
            "Retry now"
          )}
        </Button>
      </div>
    </section>
  );
}
