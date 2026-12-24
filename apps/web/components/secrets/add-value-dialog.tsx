"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import type { EnvTarget } from "@/app/(app)/[org]/[project]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { saveSecret } from "@/lib/save-secrets";
import { CREATE_ONLY_VERSION, isAlreadyExists, validateValue } from "@/lib/secrets";
import { ValueField } from "./value-field";

/** "Add SENTRY_DSN to staging": one value for a key another environment already has. */
export function AddValueDialog({
  target,
  secretKey,
  onAdded,
  onClose,
  returnFocus,
}: {
  target: EnvTarget | null;
  secretKey: string | null;
  onAdded?: (key: string) => void;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [value, setValue] = React.useState("");
  const [error, setError] = React.useState<string | undefined>();
  const [pending, setPending] = React.useState(false);
  const open = target !== null && secretKey !== null;
  // The opener can be cleared before Radix runs onCloseAutoFocus; remember it.
  const focusRef = React.useRef<HTMLElement | null>(null);
  if (returnFocus) focusRef.current = returnFocus;
  // Keep the last key/env on screen while the dialog closes.
  const shown = React.useRef({ key: secretKey, env: target?.env });
  if (open) shown.current = { key: secretKey, env: target?.env };

  React.useEffect(() => {
    if (open) return;
    setValue("");
    setError(undefined);
    setPending(false);
  }, [open]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!target || !secretKey || pending) return;
    const err = validateValue(value);
    if (err) {
      setError(err);
      return;
    }
    setPending(true);
    let result: Awaited<ReturnType<typeof saveSecret>>;
    try {
      result = await saveSecret(target, secretKey, value, CREATE_ONLY_VERSION);
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      toast(`Added ${secretKey} to ${target.env}.`);
      onAdded?.(secretKey);
      onClose();
      router.refresh();
      return;
    }
    setPending(false);
    // Someone else added this key since the matrix loaded; the server refused to overwrite it.
    if (isAlreadyExists(result.error)) {
      setError(`${secretKey} already exists in ${target.env}. Close this and edit it instead.`);
      router.refresh();
      return;
    }
    if (fail(result.error)) return;
    setError(result.error.message || "Couldn't add the secret. Try again.");
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent
        className="sm:max-w-lg"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          const el = focusRef.current;
          if (el?.isConnected) {
            e.preventDefault();
            el.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            Add <span className="font-mono">{shown.current.key}</span> to {shown.current.env}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${ids}-value`}>Value</Label>
            <ValueField
              id={`${ids}-value`}
              rows={4}
              value={value}
              readOnly={pending}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${ids}-error` : undefined}
              onChange={(e) => {
                setValue(e.target.value);
                setError(undefined);
              }}
            />
            <FieldError id={`${ids}-error`}>{error}</FieldError>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <GuardedButton type="submit" variant="primary" size="form" aria-busy={pending} disabled={pending}>
              <PendingLabel pending={pending} idle={`Add to ${shown.current.env ?? ""}`} busy="Adding…" />
            </GuardedButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
