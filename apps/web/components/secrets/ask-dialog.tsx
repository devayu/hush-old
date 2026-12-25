"use client";

import { type KeyRequestCreated, type KeyRequestItem, LIMITS } from "@hush/shared";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { askKeysAction, cancelKeyRequestAction, type EnvTarget } from "@/app/(app)/[org]/[project]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { useCopied } from "@/components/q/use-copied";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/format";
import { keyNames, spokenAge, validateKey } from "@/lib/secrets";
import { ValueField } from "./value-field";

const names = (keys: readonly string[]) =>
  keys.length > 3 ? `${keys.slice(0, 3).join(", ")} and ${keys.length - 3} more` : keys.join(", ");

/** Makes a link for someone without an account, who then sends the keys. */
export function AskDialog({
  target,
  existing,
  missing,
  onClose,
}: {
  target: EnvTarget;
  existing: ReadonlySet<string>;
  /** Filled in to begin with: the names other environments have and this one lacks. */
  missing: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const id = React.useId();
  const [text, setText] = React.useState(() => missing.slice(0, LIMITS.keysPerRequest).join("\n"));
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const [made, setMade] = React.useState<(KeyRequestCreated & { keys: string[] }) | null>(null);
  const keys = keyNames(text);

  function problem(): string | undefined {
    if (keys.length === 0) return "Name at least one key.";
    if (keys.length > LIMITS.keysPerRequest) return `Ask for at most ${LIMITS.keysPerRequest} keys at a time.`;
    const bad = keys.find((k) => validateKey(k));
    if (bad) return `${bad}: ${validateKey(bad)}`;
    const taken = keys.filter((k) => existing.has(k));
    if (taken.length === 0) return undefined;
    return `${names(taken)} already ${taken.length === 1 ? "has a value" : "have values"} in ${target.env}. A link can only add keys.`;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    const wrong = problem();
    setError(wrong ?? null);
    if (wrong) return;
    setPending(true);
    const r = await askKeysAction(target, keys).catch(() => null);
    setPending(false);
    if (r?.ok) {
      setMade({ ...r.data, keys });
      router.refresh();
    } else if (!r) fail("network");
    else if (!fail(r.error)) setError(r.error.message || "Couldn't make the link. Try again.");
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {made ? (
          <LinkOnce made={made} onClose={onClose} />
        ) : (
          <form onSubmit={onSubmit} noValidate className="contents">
            <DialogHeader>
              <DialogTitle>Ask someone for a key</DialogTitle>
              <DialogDescription>
                They open a link and paste it. It lands in {target.project} {target.env}. They don't need an account.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor={id}>Key names, one per line</Label>
              <ValueField
                id={id}
                rows={4}
                placeholder="STRIPE_SECRET_KEY"
                value={text}
                readOnly={pending}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(e) => {
                  setText(e.target.value);
                  setError(null);
                }}
              />
              <FieldError id={`${id}-error`}>{error}</FieldError>
            </div>
            <DialogFooter>
              <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <GuardedButton type="submit" variant="primary" size="form" disabled={pending} aria-busy={pending}>
                <PendingLabel pending={pending} idle="Make a link" busy="Making the link…" />
              </GuardedButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LinkOnce({ made, onClose }: { made: KeyRequestCreated & { keys: string[] }; onClose: () => void }) {
  const [copied, setCopied] = useCopied();
  const copyRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => copyRef.current?.focus(), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(made.url);
      setCopied(true);
    } catch {
      toast("Select the link and copy it manually.");
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Send them this link</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          It works once, until {formatDate(made.expiresAt)}, and can only add {names(made.keys)}. Whoever has it can use
          it, so send it to one person.
        </DialogDescription>
      </DialogHeader>
      <code className="q-panel-in select-all bg-surface px-3 py-2.5 type-mono [overflow-wrap:anywhere]">
        {made.url}
      </code>
      <p className="type-caption text-foreground-3">Copy it now. hush can't show it again.</p>
      <DialogFooter>
        <Button variant="ghost" size="form" onClick={onClose}>
          Done
        </Button>
        <Button ref={copyRef} variant="primary" size="form" className="min-w-32" onClick={copy}>
          {copied ? <CheckIcon className="q-check" /> : <CopyIcon />}
          <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
        </Button>
      </DialogFooter>
    </>
  );
}

/** One line for each link that still works. */
export function OpenLinks({ target, requests }: { target: EnvTarget; requests: KeyRequestItem[] }) {
  if (requests.length === 0) return null;
  return (
    <ul aria-label="Links you sent" className="mb-4 flex shrink-0 flex-col gap-1">
      {requests.map((r) => (
        <OpenLink key={r.id} target={target} request={r} />
      ))}
    </ul>
  );
}

function OpenLink({ target, request }: { target: EnvTarget; request: KeyRequestItem }) {
  const router = useRouter();
  const fail = useActionFailure();
  const [pending, setPending] = React.useState(false);
  const what = names(request.keys);

  async function cancel() {
    setPending(true);
    const r = await cancelKeyRequestAction(target, request.id).catch(() => null);
    if (r?.ok) toast(`Cancelled the link for ${what}.`);
    else if (r?.error.status === 404) toast("That link was already used or cancelled.");
    else {
      setPending(false);
      if (!r) fail("network");
      else if (!fail(r.error)) toast("Couldn't cancel the link. Try again.");
      return;
    }
    router.refresh();
  }

  return (
    <li className="flex min-h-9 items-center gap-4 type-body text-foreground-2">
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]" suppressHydrationWarning>
        Waiting for <span className="type-mono text-foreground">{what}</span>.{" "}
        <span className="text-foreground-3">
          {request.openedAt ? `Link opened ${spokenAge(request.openedAt)}` : "Link not opened yet"}, works until{" "}
          {formatDate(request.expiresAt)}.
        </span>
      </p>
      <GuardedButton
        variant="ghost"
        className="-mr-2 shrink-0 px-2"
        disabled={pending}
        aria-busy={pending}
        aria-label={`Cancel the link for ${what}`}
        onClick={() => void cancel()}
      >
        <PendingLabel pending={pending} idle="Cancel link" busy="Cancelling…" />
      </GuardedButton>
    </li>
  );
}
