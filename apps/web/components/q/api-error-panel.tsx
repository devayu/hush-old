"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { BlockLoader } from "./block-loader";
import { useHealth } from "./health-provider";
import { PixelHeading } from "./pixel-heading";
import { ViewfinderFrame } from "./viewfinder-frame";

const READINGS = {
  unreachable: {
    title: "API unreachable",
    body: "The hush API is not responding. Secrets can't be loaded or changed until it's back.",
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

  const retry = useCallback(() => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }, [router, reset]);

  // Opens the page by itself once the API is back. Only then: an error while it is up would repeat forever.
  const wasAway = useRef(false);
  useEffect(() => {
    if (status === "down" || status === "degraded") wasAway.current = true;
    else if (status === "ok" && wasAway.current) {
      wasAway.current = false;
      retry();
    }
  }, [status, retry]);

  return (
    <ViewfinderFrame as="section">
      <div className="flex flex-col items-start gap-4 p-8 max-sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="inline-block size-2 shrink-0 border border-destructive" />
          <PixelHeading size={22} as="h1">
            {reading.title}
          </PixelHeading>
        </div>
        <p className="max-w-prose type-body text-foreground-2 text-pretty">{reading.body}</p>
        <Button variant="secondary" disabled={pending} onClick={retry}>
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
    </ViewfinderFrame>
  );
}
