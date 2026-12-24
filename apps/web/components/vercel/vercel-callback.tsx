"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { completeVercelAction } from "@/app/(app)/[org]/vercel/actions";
import { BlockLoader } from "@/components/q/block-loader";
import { EmptyState } from "@/components/q/empty-state";
import { useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";

const FROM_HUSH = "Open the Vercel page in hush and choose Connect Vercel there.";

/** Finishes the connection once, then opens the Vercel page. */
export function VercelCallback({ code, state }: { code: string | null; state: string | null }) {
  const router = useRouter();
  const fail = useActionFailure();
  const [problem, setProblem] = React.useState<string | null>(code && state ? null : FROM_HUSH);
  const started = React.useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the code works once, so this must run once
  React.useEffect(() => {
    if (!code || !state || started.current) return;
    started.current = true;
    void completeVercelAction(code, state)
      .catch(() => null)
      .then((res) => {
        if (res?.ok) {
          toast("Connected Vercel.");
          router.replace(`/${res.data.org}/vercel`);
        } else if (!res || fail(res.error)) setProblem("hush didn't answer in time. Start again from the Vercel page.");
        else setProblem(res.error.message);
      });
  }, []);

  if (!problem) {
    return (
      <p role="status" className="flex items-center gap-3 type-body text-foreground-2">
        <BlockLoader />
        Connecting Vercel…
      </p>
    );
  }
  return (
    <EmptyState
      title="Vercel isn't connected"
      body={problem}
      action={
        <Button asChild variant="primary">
          <a href="/">Back to hush</a>
        </Button>
      }
    />
  );
}
