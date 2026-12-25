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
import { Skeleton } from "@/components/q/skeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate, relativeTime } from "@/lib/format";
import { createPasskey } from "@/lib/passkey";
import { ProofForm } from "./proof-dialog";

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
          <ProofForm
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
          <ProofForm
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
        <div className="q-delayed flex h-14 flex-col justify-center gap-2">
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
