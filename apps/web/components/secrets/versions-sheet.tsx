"use client";

import type { SecretMetaItem, SecretVersionItem } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { type EnvTarget, listVersionsAction, restoreSecretAction } from "@/app/(app)/[org]/[project]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { Skeleton } from "@/components/q/skeleton";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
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
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { actorName, shortTimestamp } from "@/lib/secrets";

type Load = { s: "loading" } | { s: "error" } | { s: "ready"; versions: SecretVersionItem[] };

/**
 * Version list for one key (metadata only, never values). Restoring creates a new
 * version after a confirm; the sheet stays open and reloads the list.
 */
export function VersionsSheet({
  target,
  item,
  onClose,
}: {
  target: EnvTarget;
  item: SecretMetaItem;
  onClose: () => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const [load, setLoad] = React.useState<Load>({ s: "loading" });
  const [confirming, setConfirming] = React.useState<number | null>(null);
  const [restoring, setRestoring] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [current, setCurrent] = React.useState(item);
  // The "Restore vN" button that opened the confirm; focus returns here on close.
  const openerRef = React.useRef<HTMLButtonElement | null>(null);
  // Keep the last version in the copy while the confirm animates out.
  const shownVersion = React.useRef(0);
  if (confirming !== null) shownVersion.current = confirming;
  const confirmV = shownVersion.current;
  const env = target.env;
  const key = item.key;

  const fetchVersions = React.useCallback(async () => {
    // Keep the rows on screen while reloading after a restore, so the opener stays mounted.
    setLoad((l) => (l.s === "ready" ? l : { s: "loading" }));
    const r = await listVersionsAction(target, key).catch(() => null);
    if (r?.ok) setLoad({ s: "ready", versions: r.data.versions });
    else {
      setLoad({ s: "error" });
      if (r) fail(r.error);
    }
  }, [target, key, fail]);

  // Fetch once per key; fail() is recreated every render, so fetchVersions is too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  React.useEffect(() => {
    void fetchVersions();
  }, [key]);

  async function restore(version: number) {
    if (restoring) return;
    setRestoring(true);
    setError(null);
    let r: Awaited<ReturnType<typeof restoreSecretAction>>;
    try {
      r = await restoreSecretAction(target, key, version);
    } catch {
      setRestoring(false);
      setConfirming(null);
      fail("network");
      return;
    }
    setRestoring(false);
    setConfirming(null);
    if (!r.ok) {
      if (fail(r.error)) return;
      setError(r.error.message || `Couldn't restore v${version}.`);
      // The key changed under us; show the latest history.
      if (r.error.status === 409 || r.error.status === 412) {
        router.refresh();
        void fetchVersions();
      }
      return;
    }
    toast(`Restored ${key} to v${version}'s value as v${r.data.version}.`);
    setCurrent((c) => ({ ...c, version: r.data.version, updatedAt: new Date().toISOString() }));
    router.refresh();
    void fetchVersions();
  }

  // The live version is not in the history table; show it on top.
  const rows: { version: number; at: string; by: string; deleted: boolean; current: boolean }[] = [
    {
      version: current.version,
      at: current.updatedAt,
      by: actorName(current.updatedBy),
      deleted: false,
      current: true,
    },
  ];
  if (load.s === "ready") {
    for (const v of load.versions) {
      if (v.version === current.version) continue;
      rows.push({
        version: v.version,
        at: v.createdAt,
        by: actorName(v.createdBy),
        deleted: v.deleted,
        current: false,
      });
    }
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-[480px] max-w-full max-sm:w-full">
        <div className="flex flex-col gap-1.5 border-line border-b p-6 pr-12">
          <span className="type-pixel-11 text-foreground-3">HISTORY · {env}</span>
          <SheetTitle className="[overflow-wrap:anywhere]">
            <span className="font-mono">{key}</span> history in {env}
          </SheetTitle>
          <SheetDescription>
            Restoring copies an old value into a new version. Values aren't shown here.
          </SheetDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <p
              role="alert"
              className="border-line border-b bg-destructive-subtle px-6 py-3 type-caption text-destructive-text"
            >
              {error}
            </p>
          ) : null}
          <ol aria-label={`Versions of ${key}`}>
            {rows.map((r) => (
              <li
                key={r.version}
                className="flex min-h-12 items-center gap-3 border-line border-b px-6 py-2.5 transition-colors duration-150 hover:bg-hover"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2 type-mono tabular-nums text-foreground">
                    v{r.version}
                    {r.current ? (
                      <span className="border border-accent/35 bg-surface px-1.5 py-0.5 type-pixel-11 text-accent-text">
                        CURRENT
                      </span>
                    ) : null}
                    {r.deleted ? (
                      <span className="border border-destructive/35 bg-destructive-subtle px-1.5 py-0.5 type-pixel-11 text-destructive-text">
                        DELETED
                      </span>
                    ) : null}
                  </span>
                  <span className="truncate type-caption tabular-nums text-foreground-3" suppressHydrationWarning>
                    {shortTimestamp(r.at)} · {r.by}
                  </span>
                </div>
                {r.current ? null : (
                  <GuardedButton
                    variant="secondary"
                    disabled={restoring}
                    aria-haspopup="dialog"
                    onClick={(e) => {
                      openerRef.current = e.currentTarget;
                      setError(null);
                      setConfirming(r.version);
                    }}
                  >
                    Restore v{r.version}
                  </GuardedButton>
                )}
              </li>
            ))}
          </ol>
          {load.s === "loading" ? (
            <div role="status" aria-label="Loading versions" className="q-delayed flex flex-col">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex h-14.25 items-center gap-3 border-line border-b px-6">
                  <Skeleton className="w-24" />
                  <Skeleton className="ml-auto w-20" />
                </div>
              ))}
            </div>
          ) : load.s === "error" ? (
            <div className="flex items-center gap-3 px-6 py-4">
              <p className="type-caption text-destructive-text">Couldn't load older versions.</p>
              <Button variant="ghost" onClick={() => void fetchVersions()}>
                Retry
              </Button>
            </div>
          ) : rows.length === 1 ? (
            <p className="px-6 py-4 type-caption text-foreground-3">No older versions.</p>
          ) : null}
        </div>
      </SheetContent>
      <AlertDialog open={confirming !== null} onOpenChange={(o) => !o && !restoring && setConfirming(null)}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            const el = openerRef.current;
            if (el?.isConnected) {
              e.preventDefault();
              el.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              Restore v{confirmV} in {env}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-pretty">
              This replaces the live value with v{confirmV}&apos;s value as a new version. The current value stays in
              history, so this can be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus disabled={restoring}>
              Cancel
            </AlertDialogCancel>
            <Button
              variant="primary"
              onClick={() => confirming !== null && void restore(confirming)}
              disabled={restoring}
              aria-busy={restoring}
            >
              <PendingLabel pending={restoring} idle={`Restore v${confirmV}`} busy="Restoring…" />
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
}
