"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { BlockLoader } from "./block-loader";
import { DitherBand } from "./dither";
import { useHealth } from "./health-provider";
import { PixelHeading } from "./pixel-heading";

/** Route-segment error: an "API unreachable" panel inside the shell, never a white screen. */
export function ApiErrorPanel({ reset }: { reset: () => void }) {
  const router = useRouter();
  const { recheck } = useHealth();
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
          API unreachable
        </PixelHeading>
        <p className="max-w-prose type-body text-foreground-2 text-pretty">
          The quickie API is not responding. Secrets can&apos;t be loaded or changed until it&apos;s back.
        </p>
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
