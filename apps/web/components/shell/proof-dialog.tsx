"use client";

import * as React from "react";
import type { Proof } from "@/app/(app)/[org]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ActionResult } from "@/lib/action-result";
import { ProofFields, useProof } from "./account";

/** One step that needs the user to confirm it is them. Mount it to open it; `onClose(true)` after success. */
export function ProofDialog({
  title,
  description,
  action,
  busy,
  submit,
  onClose,
}: {
  title: string;
  description: string;
  action: string;
  busy: string;
  submit: (proof: Proof) => Promise<ActionResult<null>>;
  onClose: (done: boolean) => void;
}) {
  const id = React.useId();
  const [opener] = React.useState(() => document.activeElement as HTMLElement | null);
  const proof = useProof();
  const retry = useRetryAfter();
  const fail = useActionFailure();
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || retry.active) return;
    const missing = proof.missing();
    if (missing.password || missing.code) return proof.reject(missing);
    setPending(true);
    setMessage(null);
    const res = await submit(proof.body()).catch(() => null);
    setPending(false);
    if (!res) fail("network");
    else if (res.ok) onClose(true);
    else if (res.error.status === 429) retry.start(res.error.retryAfterSeconds ?? 60);
    else if (!fail(res.error) && !proof.failed(res.error.code)) setMessage(res.error.message);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose(false)}>
      <DialogContent
        className="gap-6 p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          opener?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="text-pretty">{description}</DialogDescription>
        </DialogHeader>
        <form id={id} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <ProofFields proof={proof} disabled={pending} />
          <p role="alert" className="type-body text-destructive-text empty:hidden">
            {retry.active ? <RetryAfterMessage remaining={retry.remaining} announced={retry.announced} /> : message}
          </p>
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary" size="form" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="submit"
            form={id}
            variant="primary"
            size="form"
            disabled={pending || retry.active}
            aria-busy={pending}
          >
            <PendingLabel pending={pending} idle={action} busy={busy} />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
