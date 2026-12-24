"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import type { EnvTarget } from "@/app/(app)/[org]/[project]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { saveSecrets } from "@/lib/save-secrets";
import { fillResultMessage, isAlreadyExists, plural, takenKeys, validateValue } from "@/lib/secrets";
import { ValueField } from "./value-field";

/**
 * "Fill missing keys in staging": one blank value per missing key. Blank rows are
 * skipped. Values are typed here, never copied from another environment.
 */
export function FillMissingSheet({
  target,
  keys,
  open,
  onOpenChange,
}: {
  target: EnvTarget;
  keys: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [errors, setErrors] = React.useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    if (open) return;
    setValues({});
    setErrors({});
    setFormError(null);
    setPending(false);
  }, [open]);

  const filled = keys.filter((k) => (values[k] ?? "") !== "");
  const env = target.env;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || filled.length === 0) return;
    const errs: Record<string, string | undefined> = {};
    for (const k of filled) errs[k] = validateValue(values[k] ?? "");
    setErrors(errs);
    const firstBad = filled.find((k) => errs[k]);
    if (firstBad) {
      document.getElementById(`${ids}-${firstBad}`)?.focus();
      return;
    }
    setPending(true);
    setFormError(null);
    const upsert: Record<string, string> = {};
    for (const k of filled) upsert[k] = values[k] ?? "";
    let result: Awaited<ReturnType<typeof saveSecrets>>;
    try {
      result = await saveSecrets(target, upsert, { createOnly: true });
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      toast(fillResultMessage(env, result.data));
      onOpenChange(false);
      router.refresh();
      return;
    }
    setPending(false);
    // Someone else added some of these keys since the matrix loaded; nothing was written.
    if (isAlreadyExists(result.error)) {
      const taken = takenKeys(result.error);
      const errs: Record<string, string | undefined> = {};
      for (const k of taken) errs[k] = `${k} already exists in ${env}. Clear this value to skip it.`;
      setErrors(errs);
      setFormError(`Nothing was added. ${result.error.message} Edit existing keys from the secrets table.`);
      const first = taken[0];
      if (first) document.getElementById(`${ids}-${first}`)?.focus();
      return;
    }
    if (fail(result.error)) return;
    setFormError(result.error.message || "Couldn't add the secrets. Try again.");
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <SheetContent className="w-[560px] max-w-full max-sm:w-full">
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-col gap-1.5 border-line border-b p-6 pr-12">
            <span className="type-pixel-11 text-warning-text">
              {keys.length} MISSING · {env}
            </span>
            <SheetTitle>Fill missing keys in {env}</SheetTitle>
            <SheetDescription className="text-pretty">
              Leave a value blank to skip that key. Values are never copied from other environments.
            </SheetDescription>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
            {keys.map((k) => (
              <div key={k} className="flex flex-col gap-2">
                <label
                  htmlFor={`${ids}-${k}`}
                  className="type-mono font-medium text-foreground [overflow-wrap:anywhere]"
                >
                  {k}
                </label>
                <ValueField
                  id={`${ids}-${k}`}
                  grow
                  rows={1}
                  value={values[k] ?? ""}
                  readOnly={pending}
                  aria-invalid={errors[k] ? true : undefined}
                  aria-describedby={errors[k] ? `${ids}-${k}-error` : undefined}
                  onChange={(e) => {
                    const v = e.target.value;
                    setValues((x) => ({ ...x, [k]: v }));
                    setErrors((x) => ({ ...x, [k]: undefined }));
                  }}
                />
                <FieldError id={`${ids}-${k}-error`}>{errors[k]}</FieldError>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2 border-line border-t p-6">
            {formError ? (
              <p role="alert" className="type-caption text-destructive-text">
                {formError}
              </p>
            ) : null}
            <div className="flex gap-2 max-sm:flex-col-reverse sm:justify-end">
              <Button variant="ghost" size="form" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancel
              </Button>
              <GuardedButton
                type="submit"
                variant="primary"
                size="form"
                aria-busy={pending}
                disabled={pending || filled.length === 0}
              >
                <PendingLabel
                  pending={pending}
                  idle={`Add ${plural(filled.length, "secret", "secrets")} to ${env}`}
                  busy="Adding…"
                />
              </GuardedButton>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
