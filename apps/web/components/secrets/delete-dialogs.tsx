"use client";

import type { SharedSource } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import {
  deleteEnvAction,
  deleteSecretAction,
  type EnvTarget,
  linkSecretsAction,
  restoreSecretAction,
} from "@/app/(app)/[org]/[project]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { useActionFailure } from "@/components/q/write-guard";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { plural } from "@/lib/secrets";

/** The toast offers Undo, which restores the deleted version. */
export function DeleteSecretDialog({
  target,
  secretKey,
  version,
  shared,
  onClose,
  onDeleted,
}: {
  target: EnvTarget;
  secretKey: string;
  version: number;
  /** For a linked key: only the link goes. */
  shared?: SharedSource;
  onClose: () => void;
  onDeleted: (key: string) => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const env = target.env;

  async function undo() {
    const again = shared
      ? linkSecretsAction(target, [{ key: secretKey, shared }], false)
      : restoreSecretAction(target, secretKey, version);
    const r = await again.catch(() => null);
    if (!r) {
      fail("network");
      return;
    }
    if (!r.ok) {
      if (!fail(r.error)) {
        toast(
          `Couldn't restore ${secretKey}. ${shared ? "Link it again by hand." : "Use version history to try again."}`,
        );
      }
      return;
    }
    toast(
      "version" in r.data
        ? `Restored ${secretKey} to v${version}'s value as v${r.data.version}.`
        : `Linked ${secretKey} in ${env} again.`,
    );
    router.refresh();
  }

  async function confirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    let r: Awaited<ReturnType<typeof deleteSecretAction>>;
    try {
      r = await deleteSecretAction(target, secretKey);
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    setPending(false);
    if (r.ok) {
      onDeleted(secretKey);
      toast(`Deleted ${secretKey} from ${env}.`, { action: { label: "Undo", onClick: () => void undo() } });
      router.refresh();
      return;
    }
    if (fail(r.error)) return;
    setError(r.error.message || "Couldn't delete. Try again.");
  }

  return (
    <AlertDialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="[overflow-wrap:anywhere]">
            Delete {secretKey} from {env}?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            Apps reading {env} lose this value on their next{" "}
            <code className="border border-line bg-surface px-1 py-0.5 type-mono-sm text-foreground">hush run</code>.
            {shared
              ? "The shared key and the other projects that use it stay as they are."
              : "The last version is kept and can be restored."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p role="alert" className="type-caption text-destructive-text">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={() => void confirm()} disabled={pending} aria-busy={pending}>
            <PendingLabel pending={pending} idle={`Delete from ${env}`} busy="Deleting…" />
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Shows the secret count; typing the slug is required when the env holds secrets (sent with force=true). */
export function DeleteEnvDialog({
  target,
  secretCount,
  onClose,
}: {
  target: EnvTarget;
  secretCount: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [typed, setTyped] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const env = target.env;
  const needsTyping = secretCount > 0;
  const ok = !needsTyping || typed === env;

  async function confirm() {
    if (pending || !ok) return;
    setPending(true);
    setError(null);
    let r: Awaited<ReturnType<typeof deleteEnvAction>>;
    try {
      r = await deleteEnvAction(target, needsTyping);
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (r.ok) {
      toast(`Deleted ${env} from ${target.project}.`);
      router.push(`/${target.org}/${target.project}`);
      return;
    }
    setPending(false);
    if (fail(r.error)) return;
    setError(r.error.message || "Couldn't delete the environment. Try again.");
  }

  return (
    <AlertDialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete {env} from {target.project}?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            {needsTyping ? (
              <>
                {env} holds {plural(secretCount, "secret", "secrets")}. Apps reading {env} lose all of them on their
                next{" "}
                <code className="border border-line bg-surface px-1 py-0.5 type-mono-sm text-foreground">hush run</code>
                . This can't be undone.
              </>
            ) : (
              `${env} has no secrets. This can't be undone.`
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
          className="flex flex-col gap-4"
        >
          {needsTyping ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${ids}-confirm`}>
                Type <span className="font-mono">{env}</span> to confirm
              </Label>
              <Input
                id={`${ids}-confirm`}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="font-mono sm:text-[13px]"
                value={typed}
                readOnly={pending}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="type-caption text-destructive-text">
              {error}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button type="submit" variant="destructive" disabled={pending || !ok} aria-busy={pending}>
              <PendingLabel pending={pending} idle={`Delete ${env}`} busy="Deleting…" />
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
