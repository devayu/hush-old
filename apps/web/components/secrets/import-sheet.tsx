"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { batchSecretsAction, type EnvTarget } from "@/app/(app)/[org]/[project]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { type ImportRow, importCounts, importPreview, plural } from "@/lib/secrets";
import { ValueField } from "./value-field";

function StatusText({ row }: { row: ImportRow }) {
  switch (row.status) {
    case "new":
      return <span className="text-foreground">New</span>;
    case "overwrite":
      return <span className="text-warning-text">Overwrites v{row.version}</span>;
    case "skipped":
      return <span className="text-foreground-3">Skipped, exists</span>;
    default:
      return <span className="text-destructive-text">Invalid key</span>;
  }
}

/**
 * Paste a .env file, preview it client-side with the shared parser, then send one
 * batch. Existing keys are skipped unless "Overwrite existing keys" is on.
 */
export function ImportSheet({
  target,
  existing,
  open,
  onOpenChange,
}: {
  target: EnvTarget;
  /** Live key -> version. */
  existing: ReadonlyMap<string, number>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [text, setText] = React.useState("");
  const [overwrite, setOverwrite] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const env = target.env;
  const deferred = React.useDeferredValue(text);

  React.useEffect(() => {
    if (open) return;
    setText("");
    setOverwrite(false);
    setPending(false);
    setError(null);
  }, [open]);

  const preview = React.useMemo(
    () => importPreview(deferred, existing, overwrite, env),
    [deferred, existing, overwrite, env],
  );
  const sending = preview.counts.new + preview.counts.overwrite;
  const invalid = preview.rows.filter((r) => r.status === "invalid");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || sending === 0 || preview.blocker || deferred !== text) return;
    setPending(true);
    setError(null);
    let result: Awaited<ReturnType<typeof batchSecretsAction>>;
    try {
      result = await batchSecretsAction(target, preview.upsert);
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      const { created, updated } = result.data;
      toast(
        `Imported to ${env}: ${created.length} created, ${updated.length} updated, ${preview.counts.skipped} skipped.`,
      );
      onOpenChange(false);
      router.refresh();
      return;
    }
    setPending(false);
    if (fail(result.error)) return;
    setError(result.error.message || "Couldn't import. Try again.");
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <SheetContent className="w-[560px] max-w-full max-sm:w-full">
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-col gap-1.5 border-line border-b p-6 pr-12">
            <span className="type-pixel-11 text-foreground-3">IMPORT · {env}</span>
            <SheetTitle>Import .env to {env}</SheetTitle>
            <SheetDescription>Paste the file. Nothing is saved until you import.</SheetDescription>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${ids}-text`}>.env contents</Label>
              <ValueField
                id={`${ids}-text`}
                rows={12}
                placeholder="DATABASE_URL=postgres://…"
                value={text}
                readOnly={pending}
                onChange={(e) => {
                  setText(e.target.value);
                  setError(null);
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id={`${ids}-overwrite`}
                checked={overwrite}
                onCheckedChange={(v) => setOverwrite(v === true)}
                disabled={pending}
              />
              <Label htmlFor={`${ids}-overwrite`} className="type-body">
                Overwrite existing keys
              </Label>
            </div>

            {preview.rows.length > 0 ? (
              <section aria-label="Preview" className="flex flex-col gap-2">
                <p className="type-body-strong tabular-nums text-foreground" aria-live="polite">
                  {importCounts(preview.counts)}
                </p>
                {preview.blocker ? (
                  <p role="alert" className="type-caption text-destructive-text">
                    {preview.blocker}
                  </p>
                ) : null}
                {invalid.length > 0 ? (
                  <ul className="flex flex-col gap-1">
                    {invalid.map((r) => (
                      <li key={r.key} className="type-caption text-destructive-text [overflow-wrap:anywhere]">
                        Line {r.line}: {r.error}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="overflow-hidden bg-surface">
                  <table className="w-full table-fixed border-collapse type-body">
                    <caption className="sr-only">Import preview for {env}</caption>
                    <thead>
                      <tr className="h-8 border-line border-b bg-plate">
                        <th scope="col" className="w-[45%] px-3 text-left type-th text-foreground-3">
                          Key
                        </th>
                        <th scope="col" className="px-3 text-left type-th text-foreground-3">
                          Status
                        </th>
                        <th scope="col" className="w-28 px-3 text-left type-th text-foreground-3">
                          Value
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r) => (
                        <tr key={`${r.line}-${r.key}`} className="h-8 border-line border-b last:border-0">
                          <th scope="row" className="truncate px-3 text-left type-mono font-medium text-foreground">
                            {r.key}
                          </th>
                          <td className="px-3 type-caption">
                            <StatusText row={r} />
                          </td>
                          <td className="px-3">
                            <span className="inline-flex h-5 w-20 items-center justify-center border border-line bg-secret px-1.5">
                              <span aria-hidden="true" className="bayer-veil h-2 w-16" />
                              <span className="sr-only">Hidden value</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : text.trim() ? (
              <p className="type-caption text-foreground-3">No KEY=value lines found.</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2 border-line border-t p-6">
            {error ? (
              <p role="alert" className="type-caption text-destructive-text">
                {error}
              </p>
            ) : null}
            <div className="flex gap-3 max-sm:flex-col-reverse sm:justify-end">
              <Button variant="ghost" size="form" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancel
              </Button>
              <GuardedButton
                type="submit"
                variant="primary"
                size="form"
                aria-busy={pending}
                disabled={pending || sending === 0 || Boolean(preview.blocker)}
              >
                <PendingLabel
                  pending={pending}
                  idle={`Import ${plural(sending, "secret", "secrets")} to ${env}`}
                  busy="Importing…"
                />
              </GuardedButton>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
