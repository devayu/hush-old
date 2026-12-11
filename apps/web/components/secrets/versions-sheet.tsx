"use client";

import type { SecretMetaItem, SecretVersionItem } from "@quickie/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { type EnvTarget, listVersionsAction, restoreSecretAction } from "@/app/(app)/[org]/[project]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { Skeleton } from "@/components/q/skeleton";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { actorName, shortTimestamp } from "@/lib/secrets";

type Load = { s: "loading" } | { s: "error" } | { s: "ready"; versions: SecretVersionItem[] };

/** Version list for one key (metadata only, never values). Restoring creates a new version; no confirm. */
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
  const [restoring, setRestoring] = React.useState<number | null>(null);
  const [current, setCurrent] = React.useState(item);
  const env = target.env;
  const key = item.key;

  const fetchVersions = React.useCallback(async () => {
    setLoad({ s: "loading" });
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
    if (restoring !== null) return;
    setRestoring(version);
    let r: Awaited<ReturnType<typeof restoreSecretAction>>;
    try {
      r = await restoreSecretAction(target, key, version);
    } catch {
      setRestoring(null);
      fail("network");
      return;
    }
    setRestoring(null);
    if (!r.ok) {
      if (!fail(r.error)) toast(r.error.message || `Couldn't restore v${version}.`);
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
        <div className="flex flex-col gap-2 border-line border-b p-6 pr-12">
          <SheetTitle className="[overflow-wrap:anywhere]">
            <span className="font-mono">{key}</span> history in {env}
          </SheetTitle>
          <SheetDescription>
            Restoring copies an old value into a new version. Values aren't shown here.
          </SheetDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ol aria-label={`Versions of ${key}`}>
            {rows.map((r) => (
              <li key={r.version} className="flex min-h-12 items-center gap-3 border-line border-b px-6 py-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2 type-mono tabular-nums text-foreground">
                    v{r.version}
                    {r.current ? <span className="type-body text-foreground-2">· current</span> : null}
                    {r.deleted ? <span className="type-mono-sm text-destructive-text">deleted</span> : null}
                  </span>
                  <span className="truncate type-caption tabular-nums text-foreground-3" suppressHydrationWarning>
                    {shortTimestamp(r.at)} · {r.by}
                  </span>
                </div>
                {r.current ? null : (
                  <GuardedButton
                    variant="secondary"
                    disabled={restoring !== null}
                    aria-busy={restoring === r.version}
                    onClick={() => void restore(r.version)}
                  >
                    <PendingLabel pending={restoring === r.version} idle={`Restore v${r.version}`} busy="Restoring…" />
                  </GuardedButton>
                )}
              </li>
            ))}
          </ol>
          {load.s === "loading" ? (
            <div role="status" aria-label="Loading versions" className="flex flex-col">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex h-12 items-center gap-3 border-line border-b px-6">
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
    </Sheet>
  );
}
