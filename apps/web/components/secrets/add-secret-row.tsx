"use client";

import { LIMITS } from "@hush/shared";
import * as React from "react";
import { toast } from "sonner";
import type { EnvTarget } from "@/app/(app)/[org]/[project]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveSecret } from "@/lib/save-secrets";
import { CREATE_ONLY_VERSION, isAlreadyExists, upperKey, validateKey, validateValue } from "@/lib/secrets";
import { ValueField } from "./value-field";

type Errors = { key?: React.ReactNode; value?: string; form?: string };

type AddSecretProps = {
  target: EnvTarget;
  existing: ReadonlySet<string>;
  onClose: () => void;
  onAdded: (key: string) => void;
  onEditExisting: (key: string) => void;
  onUseShared?: () => void;
  onAsk?: () => void;
};

export function AddSecretRow({ colSpan, ...props }: AddSecretProps & { colSpan: number }) {
  return (
    <tr className="bg-surface">
      <td colSpan={colSpan} className="border-line border-b p-3 sm:p-4">
        <AddSecretForm {...props} />
      </td>
    </tr>
  );
}

/** Shared by the environment table and the project overview. */
export function AddSecretForm({
  target,
  existing,
  onClose,
  onAdded,
  onEditExisting,
  onUseShared,
  onAsk,
}: AddSecretProps) {
  const fail = useActionFailure();
  const ids = React.useId();
  const keyRef = React.useRef<HTMLInputElement>(null);
  const valueRef = React.useRef<HTMLTextAreaElement>(null);
  const [key, setKey] = React.useState("");
  const [value, setValue] = React.useState("");
  const [errors, setErrors] = React.useState<Errors>({});
  const [pending, setPending] = React.useState(false);
  const env = target.env;
  const full = existing.size >= LIMITS.secretsPerEnvironment;

  React.useEffect(() => {
    keyRef.current?.focus();
  }, []);

  function existsError(k: string): React.ReactNode {
    return (
      <>
        {k} already exists in {env}.{" "}
        <button
          type="button"
          className="text-foreground underline decoration-frame underline-offset-2 hover:decoration-foreground"
          onClick={() => onEditExisting(k)}
        >
          Edit it instead
        </button>
      </>
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || full) return;
    const next: Errors = {
      key: validateKey(key) ?? (existing.has(key) ? existsError(key) : undefined),
      value: validateValue(value),
    };
    setErrors(next);
    if (next.key) {
      keyRef.current?.focus();
      return;
    }
    if (next.value) {
      valueRef.current?.focus();
      return;
    }
    setPending(true);
    let result: Awaited<ReturnType<typeof saveSecret>>;
    try {
      result = await saveSecret(target, key, value, CREATE_ONLY_VERSION);
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      toast(`Added ${key} to ${env}.`);
      onAdded(key);
      return;
    }
    setPending(false);
    // Someone else added this key since the page loaded; the server refused to overwrite it.
    if (isAlreadyExists(result.error)) {
      setErrors({ key: existsError(key) });
      keyRef.current?.focus();
      return;
    }
    if (fail(result.error)) return;
    setErrors({ form: result.error.message || "Couldn't add the secret. Try again." });
  }

  return (
    <form
      aria-label={`Add a secret to ${env}`}
      onSubmit={onSubmit}
      noValidate
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) {
          e.preventDefault();
          onClose();
        }
      }}
      className="q-panel-in flex flex-col gap-2"
    >
      <div className="flex items-start gap-3 max-md:flex-col max-md:items-stretch">
        <div className="flex w-[36%] min-w-0 flex-col gap-2 max-md:w-full">
          <Label htmlFor={`${ids}-key`}>Key</Label>
          <Input
            ref={keyRef}
            id={`${ids}-key`}
            placeholder="STRIPE_KEY"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono sm:text-[13px]"
            value={key}
            readOnly={pending}
            aria-invalid={errors.key ? true : undefined}
            aria-describedby={errors.key ? `${ids}-key-error` : undefined}
            onChange={(e) => {
              const el = e.target;
              const pos = el.selectionStart;
              setKey(upperKey(el.value));
              setErrors((x) => ({ ...x, key: undefined, form: undefined }));
              // Keep the caret where it was after uppercasing.
              requestAnimationFrame(() => {
                if (pos !== null && document.activeElement === el) el.setSelectionRange(pos, pos);
              });
            }}
          />
          <FieldError id={`${ids}-key-error`}>{errors.key}</FieldError>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Label htmlFor={`${ids}-value`}>Value</Label>
          <ValueField
            ref={valueRef}
            id={`${ids}-value`}
            grow
            rows={1}
            value={value}
            readOnly={pending}
            aria-invalid={errors.value ? true : undefined}
            aria-describedby={errors.value ? `${ids}-value-error` : undefined}
            onChange={(e) => {
              setValue(e.target.value);
              setErrors((x) => ({ ...x, value: undefined, form: undefined }));
            }}
          />
          <FieldError id={`${ids}-value-error`}>{errors.value}</FieldError>
        </div>
        <div className="flex gap-4 pt-7 max-md:pt-1">
          <GuardedButton
            type="submit"
            variant="primary"
            size="form"
            aria-busy={pending}
            disabled={pending || full}
            aria-describedby={full ? `${ids}-full` : undefined}
          >
            <PendingLabel pending={pending} idle={`Add to ${env}`} busy="Adding…" />
          </GuardedButton>
          <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
        </div>
      </div>
      {onUseShared ? (
        <p className="type-caption text-foreground-3">
          Same value in several projects?{" "}
          <button
            type="button"
            disabled={pending || full}
            className="text-foreground underline decoration-frame underline-offset-2 hover:decoration-foreground"
            onClick={onUseShared}
          >
            Use a shared key
          </button>
          {onAsk ? (
            <>
              . Someone else has it?{" "}
              <button
                type="button"
                disabled={pending || full}
                className="text-foreground underline decoration-frame underline-offset-2 hover:decoration-foreground"
                onClick={onAsk}
              >
                Send them a link
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {full ? (
        <p id={`${ids}-full`} className="type-caption text-foreground-3">
          {env} has {LIMITS.secretsPerEnvironment.toLocaleString("en-US")} secrets, the limit.
        </p>
      ) : null}
      {errors.form ? (
        <p role="alert" className="type-caption text-destructive-text">
          {errors.form}
        </p>
      ) : null}
    </form>
  );
}
