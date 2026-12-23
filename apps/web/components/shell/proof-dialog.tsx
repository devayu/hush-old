"use client";

import * as React from "react";
import type { Proof } from "@/app/(app)/[org]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ActionError, ActionResult } from "@/lib/action-result";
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
  const [opener] = React.useState(() => document.activeElement as HTMLElement | null);
  const [pending, setPending] = React.useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose(false)}>
      <DialogContent
        className="gap-6 p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          opener?.focus();
        }}
      >
        <ProofForm
          title={title}
          body={description}
          submit={action}
          busy={busy}
          back="Cancel"
          onPending={setPending}
          onBack={() => onClose(false)}
          run={async (proof) => {
            const res = await submit(proof);
            if (!res.ok) return res.error;
            onClose(true);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Title, proof of identity and one action, for use inside a dialog. */
export function ProofForm({
  title,
  body,
  submit,
  busy,
  destructive,
  back = "Back",
  onPending,
  onBack,
  run,
}: {
  title: string;
  body: string;
  submit: string;
  busy: string;
  destructive?: boolean;
  back?: "Back" | "Cancel";
  onPending: (pending: boolean) => void;
  onBack: () => void;
  /** Resolves with what went wrong, or nothing. */
  run: (proof: Proof) => Promise<ActionError | string | undefined>;
}) {
  const id = React.useId();
  const proof = useProof();
  const retry = useRetryAfter();
  const fail = useActionFailure();
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const first = proof.needsPassword ? proof.refs.password : proof.refs.code;
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus once, when the step appears
  React.useEffect(() => first.current?.focus(), []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || retry.active) return;
    const missing = proof.missing();
    if (missing.password || missing.code) return proof.reject(missing);
    const busyNow = (v: boolean) => {
      setPending(v);
      onPending(v);
    };
    busyNow(true);
    setMessage(null);
    const problem = await run(proof.body()).catch(() => "network" as const);
    busyNow(false);
    if (!problem) return;
    if (problem === "network") fail("network");
    else if (typeof problem === "string") setMessage(problem);
    else if (problem.status === 429) retry.start(problem.retryAfterSeconds ?? 60);
    else if (!fail(problem) && !proof.failed(problem.code)) setMessage(problem.message);
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
        <DialogDescription className="text-pretty">{body}</DialogDescription>
      </DialogHeader>
      <form id={id} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <ProofFields proof={proof} disabled={pending} />
        <p role="alert" className="type-body text-pretty text-destructive-text empty:hidden">
          {retry.active ? <RetryAfterMessage remaining={retry.remaining} announced={retry.announced} /> : message}
        </p>
      </form>
      <DialogFooter>
        <Button variant="secondary" size="form" disabled={pending} onClick={onBack}>
          {back}
        </Button>
        <Button
          type="submit"
          form={id}
          variant={destructive ? "destructive" : "primary"}
          size="form"
          disabled={pending || retry.active}
          aria-busy={pending}
        >
          <PendingLabel pending={pending} idle={submit} busy={busy} />
        </Button>
      </DialogFooter>
    </>
  );
}
