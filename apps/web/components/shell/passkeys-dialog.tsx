"use client";

import type { PasskeyItem } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import {
  addPasskeyAction,
  listPasskeysAction,
  passkeyAddOptionsAction,
  removePasskeyAction,
} from "@/app/(app)/[org]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { Skeleton } from "@/components/q/skeleton";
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
import type { ActionError } from "@/lib/action-result";
import { formatDate, relativeTime } from "@/lib/format";
import { createPasskey } from "@/lib/passkey";
import { ProofFields, useProof } from "./account";

type Step = { kind: "list" } | { kind: "add" } | { kind: "remove"; passkey: PasskeyItem };

/** List, add and remove. Adding confirms who the user is first, then opens the browser's own prompt. */
export function PasskeysDialog({
  open,
  onOpenChange,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: React.RefObject<HTMLElement | null>;
}) {
  const router = useRouter();
  const [step, setStep] = React.useState<Step>({ kind: "list" });
  const [pending, setPending] = React.useState(false);
  const list = () => setStep({ kind: "list" });

  function done(message: string) {
    toast(message);
    list();
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !pending && onOpenChange(v)}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-6 overflow-y-auto p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocusTo.current?.focus();
          list();
        }}
      >
        {step.kind === "list" ? (
          <ListStep
            onAdd={() => setStep({ kind: "add" })}
            onRemove={(passkey) => setStep({ kind: "remove", passkey })}
          />
        ) : step.kind === "add" ? (
          <ProofStep
            title="Add a passkey"
            body="First confirm it's you. Then your browser asks where to save the passkey."
            submit="Add passkey"
            busy="Waiting for your browser…"
            onPending={setPending}
            onBack={list}
            run={async (proof) => {
              const options = await passkeyAddOptionsAction(proof);
              if (!options.ok) return options.error;
              const made = await createPasskey(options.data);
              if (!made.ok) return made.message;
              const saved = await addPasskeyAction({ ...made.response });
              if (!saved.ok) return saved.error;
              done("Passkey added.");
            }}
          />
        ) : (
          <ProofStep
            title={`Remove ${step.passkey.name}?`}
            body="It can no longer sign in to hush. You may also want to delete it from the device or password manager that holds it."
            submit="Remove passkey"
            busy="Removing…"
            destructive
            onPending={setPending}
            onBack={list}
            run={async (proof) => {
              const removed = await removePasskeyAction(step.passkey.id, proof);
              if (!removed.ok) return removed.error;
              done("Passkey removed.");
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ListStep({ onAdd, onRemove }: { onAdd: () => void; onRemove: (passkey: PasskeyItem) => void }) {
  const [passkeys, setPasskeys] = React.useState<PasskeyItem[] | "loading" | "failed">("loading");
  const load = React.useCallback(async () => {
    setPasskeys("loading");
    const res = await listPasskeysAction().catch(() => null);
    setPasskeys(res?.ok ? res.data.passkeys : "failed");
  }, []);
  React.useEffect(() => void load(), [load]);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Passkeys</DialogTitle>
        <DialogDescription>
          Sign in with your fingerprint, face or a security key. No password or authenticator code needed.
        </DialogDescription>
      </DialogHeader>
      {passkeys === "loading" ? (
        <div className="flex h-14 flex-col justify-center gap-2">
          <span className="sr-only" role="status">
            Loading passkeys
          </span>
          <Skeleton className="w-32" />
          <Skeleton className="h-3 w-52" />
        </div>
      ) : passkeys === "failed" ? (
        <div role="alert" className="flex min-h-14 flex-wrap items-center justify-between gap-4 type-body">
          Couldn&apos;t load your passkeys.
          <Button size="form" onClick={load}>
            Try again
          </Button>
        </div>
      ) : passkeys.length === 0 ? (
        <p className="flex min-h-14 items-center type-body text-foreground-2">You have no passkeys yet.</p>
      ) : (
        <ul aria-label="Your passkeys" className="flex flex-col divide-y divide-border">
          {passkeys.map((p) => (
            <li key={p.id} className="flex min-h-14 items-center justify-between gap-4 py-2">
              <div className="min-w-0">
                <p className="type-body-strong [overflow-wrap:anywhere]">{p.name}</p>
                <p className="type-caption text-foreground-3">
                  Added {formatDate(p.createdAt)}.{" "}
                  {p.lastUsedAt ? `Last used ${relativeTime(p.lastUsedAt)}.` : "Not used yet."}
                </p>
              </div>
              <Button
                variant="destructive-ghost"
                size="form"
                aria-label={`Remove ${p.name}, added ${formatDate(p.createdAt)}`}
                onClick={() => onRemove(p)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <DialogFooter>
        <Button variant="primary" size="form" onClick={onAdd}>
          Add a passkey
        </Button>
      </DialogFooter>
    </>
  );
}

function ProofStep({
  title,
  body,
  submit,
  busy,
  destructive,
  onPending,
  onBack,
  run,
}: {
  title: string;
  body: string;
  submit: string;
  busy: string;
  destructive?: boolean;
  onPending: (pending: boolean) => void;
  onBack: () => void;
  /** Resolves with what went wrong, or nothing. */
  run: (proof: ReturnType<ReturnType<typeof useProof>["body"]>) => Promise<ActionError | string | undefined>;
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
          Back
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
