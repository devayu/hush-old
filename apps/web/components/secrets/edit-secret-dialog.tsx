"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { type EnvTarget, listSecretsAction } from "@/app/(app)/[org]/[project]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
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
import { saveSecret } from "@/lib/save-secrets";
import { plural, validateValue } from "@/lib/secrets";
import { ValueField } from "./value-field";

/**
 * Write-only edit: a blank textarea, sent with If-Match on the version the user
 * saw. A 412 keeps the typed text and offers Reload; the button then names the
 * version it replaces.
 */
export function EditSecretDialog({
  target,
  secretKey,
  version,
  reaches,
  onClose,
}: {
  target: EnvTarget;
  secretKey: string;
  version: number;
  /** For a shared key: the environments that get the new value, as `project/env`. */
  reaches?: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [value, setValue] = React.useState("");
  const [expected, setExpected] = React.useState(version);
  const [reloaded, setReloaded] = React.useState(false);
  const [conflict, setConflict] = React.useState<number | "gone" | null>(null);
  const [error, setError] = React.useState<string | undefined>();
  const [pending, setPending] = React.useState(false);
  const [reloading, setReloading] = React.useState(false);
  const env = target.env;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || conflict !== null) return;
    const err = validateValue(value);
    if (err) {
      setError(err);
      return;
    }
    setPending(true);
    let result: Awaited<ReturnType<typeof saveSecret>>;
    try {
      result = await saveSecret(target, secretKey, value, expected);
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      toast(`Saved ${secretKey} to ${env} as v${result.data.version}.`);
      onClose();
      router.refresh();
      return;
    }
    setPending(false);
    if (fail(result.error)) return;
    if (result.error.status === 412) {
      // Learn the current version so the plate can name it.
      const list = await listSecretsAction(target).catch(() => null);
      const now = list?.ok ? list.data.secrets.find((s) => s.key === secretKey) : undefined;
      setConflict(now ? now.version : list?.ok ? "gone" : expected + 1);
      return;
    }
    setError(result.error.message || "Couldn't save the value. Try again.");
  }

  async function reload() {
    setReloading(true);
    const list = await listSecretsAction(target).catch(() => null);
    setReloading(false);
    if (!list?.ok) {
      if (list && fail(list.error)) return;
      toast("Couldn't reload. Try again.");
      return;
    }
    const now = list.data.secrets.find((s) => s.key === secretKey);
    router.refresh();
    if (!now) {
      setConflict("gone");
      return;
    }
    setExpected(now.version);
    setReloaded(true);
    setConflict(null);
  }

  const label = reloaded ? `Save to ${env} (replaces v${expected})` : `Save to ${env}`;

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            Edit <span className="font-mono">{secretKey}</span> in {env}
          </DialogTitle>
          <DialogDescription>Now v{expected}. The current value isn't shown; type the replacement.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {conflict !== null ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-3 border-l-2 border-l-destructive bg-destructive-subtle p-3.5"
            >
              <p className="type-body text-foreground text-pretty [overflow-wrap:anywhere]">
                {conflict === "gone"
                  ? `${secretKey} was deleted from ${env} since you opened it.`
                  : `${secretKey} changed since you opened it (now v${conflict}). Reload to see the latest version.`}
              </p>
              {conflict === "gone" ? null : (
                <Button variant="secondary" onClick={() => void reload()} disabled={reloading} aria-busy={reloading}>
                  <PendingLabel pending={reloading} idle="Reload" busy="Reloading…" />
                </Button>
              )}
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${ids}-value`}>New value</Label>
            <ValueField
              id={`${ids}-value`}
              rows={6}
              placeholder={`New value for ${secretKey}`}
              value={value}
              readOnly={pending}
              autoFocus
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${ids}-error` : undefined}
              onChange={(e) => {
                setValue(e.target.value);
                setError(undefined);
              }}
            />
            <FieldError id={`${ids}-error`}>{error}</FieldError>
          </div>
          {reaches && reaches.length > 0 ? (
            <div className="flex flex-col gap-1.5 border-l-2 border-l-warning bg-surface px-3.5 py-2.5">
              <p className="type-body text-foreground">
                This changes {plural(reaches.length, "environment", "environments")}.
              </p>
              <p className="max-h-24 overflow-y-auto type-mono-sm text-foreground-2 [overflow-wrap:anywhere]">
                {reaches.join(", ")}
              </p>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <GuardedButton
              type="submit"
              variant="primary"
              size="form"
              aria-busy={pending}
              disabled={pending || conflict !== null}
            >
              <PendingLabel pending={pending} idle={label} busy="Saving…" />
            </GuardedButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
