"use client";

import { SHARED_PROJECT, type SharedKeyItem } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { ValueField } from "@/components/secrets/value-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveSecret } from "@/lib/save-secrets";
import { CREATE_ONLY_VERSION, isAlreadyExists, upperKey, validateKey, validateValue } from "@/lib/secrets";

type Env = { slug: string; name: string };

/** Saves one value for one or more environments. `only` adds a value to a key that exists. */
export function AddSharedDialog({
  org,
  environments,
  existing,
  only,
  onClose,
  onAdded,
}: {
  org: string;
  environments: Env[];
  existing: SharedKeyItem[];
  only?: { key: string; env: string };
  onClose: () => void;
  onAdded: (key: string) => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [key, setKey] = React.useState(only?.key ?? "");
  const [value, setValue] = React.useState("");
  const [envs, setEnvs] = React.useState<string[]>(only ? [only.env] : environments.map((e) => e.slug));
  const [errors, setErrors] = React.useState<{ key?: string; value?: string; form?: string }>({});
  const [pending, setPending] = React.useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || envs.length === 0) return;
    const taken = !only && existing.some((k) => k.key === key);
    const next = {
      key:
        validateKey(key) ?? (taken ? `There is a shared key ${key} already. Open it to change its values.` : undefined),
      value: value === "" ? "Enter a value." : validateValue(value),
    };
    setErrors(next);
    if (next.key || next.value) {
      document.getElementById(`${ids}-${next.key ? "key" : "value"}`)?.focus();
      return;
    }
    setPending(true);
    const saved: string[] = [];
    for (const env of envs) {
      const r = await saveSecret({ org, project: SHARED_PROJECT, env }, key, value, CREATE_ONLY_VERSION).catch(
        () => null,
      );
      if (r?.ok) {
        saved.push(env);
        continue;
      }
      setPending(false);
      if (saved.length > 0) {
        // What is saved shows in the list. Try again saves only the rest.
        setEnvs(envs.filter((x) => !saved.includes(x)));
        router.refresh();
      }
      if (!r) fail("network");
      else if (!fail(r.error)) {
        const why = isAlreadyExists(r.error) ? `${key} already has a value for ${env}.` : r.error.message;
        setErrors({ form: saved.length > 0 ? `Saved for ${saved.join(", ")}. ${why}` : why });
      }
      return;
    }
    toast(`Saved the shared key ${key} for ${saved.join(", ")}.`);
    onAdded(key);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            {only ? `Add a value for ${only.env} to ${only.key}` : "Add a shared key"}
          </DialogTitle>
          <DialogDescription>
            {only
              ? "Projects can use it as soon as it is saved."
              : "No project gets it until you link it. That comes next."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {only ? null : (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${ids}-key`}>Key</Label>
              <Input
                id={`${ids}-key`}
                placeholder="OPENAI_API_KEY"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                className="font-mono sm:text-[13px]"
                value={key}
                readOnly={pending}
                aria-invalid={errors.key ? true : undefined}
                aria-describedby={errors.key ? `${ids}-key-error` : undefined}
                onChange={(e) => {
                  setKey(upperKey(e.target.value));
                  setErrors((x) => ({ ...x, key: undefined, form: undefined }));
                }}
              />
              <FieldError id={`${ids}-key-error`}>{errors.key}</FieldError>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${ids}-value`}>Value</Label>
            <ValueField
              id={`${ids}-value`}
              rows={3}
              value={value}
              readOnly={pending}
              autoFocus={Boolean(only)}
              aria-invalid={errors.value ? true : undefined}
              aria-describedby={errors.value ? `${ids}-value-error` : undefined}
              onChange={(e) => {
                setValue(e.target.value);
                setErrors((x) => ({ ...x, value: undefined, form: undefined }));
              }}
            />
            <FieldError id={`${ids}-value-error`}>{errors.value}</FieldError>
          </div>
          {only ? null : (
            <fieldset className="flex flex-col gap-2 border-0 p-0">
              <legend className="mb-2 type-label text-foreground">Save it for</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                {environments.map(({ slug }) => (
                  <span key={slug} className="inline-flex items-center gap-2">
                    <Checkbox
                      id={`${ids}-env-${slug}`}
                      checked={envs.includes(slug)}
                      disabled={pending}
                      onCheckedChange={(v) =>
                        setEnvs(
                          environments.map((e) => e.slug).filter((s) => (s === slug ? v === true : envs.includes(s))),
                        )
                      }
                    />
                    <Label htmlFor={`${ids}-env-${slug}`} className="type-mono">
                      {slug}
                    </Label>
                  </span>
                ))}
              </div>
              <p className="type-caption text-foreground-3">
                Each can have a value of its own. Untick prod to give it another one later.
              </p>
            </fieldset>
          )}
          {errors.form ? (
            <p role="alert" className="type-caption text-destructive-text">
              {errors.form}
            </p>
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
              disabled={pending || envs.length === 0}
            >
              <PendingLabel pending={pending} idle="Save shared key" busy="Saving…" />
            </GuardedButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
