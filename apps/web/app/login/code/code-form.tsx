"use client";

import * as React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { postAuth } from "@/lib/auth-request";
import {
  AUTH_UNKNOWN,
  AuthField,
  AuthHeader,
  AuthSubmit,
  CodeField,
  digits,
  TextButton,
  TextLink,
  useAuthForm,
} from "../auth-form";
import { withNext } from "../with-next";

/** Second factor. The password step left a 10-minute challenge cookie; there is no session yet. */
export function CodeForm({ next }: { next: string }) {
  const form = useAuthForm();
  const ref = React.useRef<HTMLInputElement>(null);
  const [backup, setBackup] = React.useState(false);
  const [value, setValue] = React.useState("");
  const [trust, setTrust] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [ended, setEnded] = React.useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: moves focus to the field that replaced the old one
  React.useEffect(() => ref.current?.focus(), [backup]);

  function reject(text: string) {
    setError(text);
    ref.current?.focus();
    ref.current?.select();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.blocked || ended) return;
    const code = backup ? value.trim() : digits(value);
    if (backup && !code) return reject("Enter one of your backup codes.");
    if (!backup && code.length !== 6) return reject("Enter the 6-digit code from your app.");
    form.setPending(true);
    form.setMessage(null);
    const path = backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp";
    const res = await postAuth(path, { code, trustDevice: trust });
    if (res.ok) return window.location.assign(next);
    if (form.failed(res.error)) return;
    switch (res.error.code) {
      case "INVALID_CODE":
        return reject("Code is incorrect. Try the one your app shows now.");
      case "INVALID_BACKUP_CODE":
        return reject("Backup code is incorrect or already used.");
      case "INVALID_TWO_FACTOR_COOKIE":
      case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
        setEnded(true);
        return form.setMessage("This sign-in ended. Enter your password again to get a new try.");
      case "user_disabled":
        return form.setMessage("This account is disabled. Ask the server administrator to re-enable it.");
      default:
        return form.setMessage(AUTH_UNKNOWN);
    }
  }

  const field = {
    ref,
    value,
    error,
    readOnly: form.pending,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue(e.target.value);
      setError(null);
    },
  };

  return (
    <section>
      <AuthHeader title="Enter your code">
        {backup
          ? "Use one of the backup codes you saved. Each works once."
          : "Open your authenticator app and enter the code for hush."}
      </AuthHeader>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {backup ? (
          <AuthField
            key="backup"
            id="backup-code"
            label="Backup code"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="aB3dE-9xYz1"
            {...field}
          />
        ) : (
          <CodeField key="totp" id="code" label="Authenticator code" {...field} />
        )}
        <div className="flex items-center gap-2">
          <Checkbox
            id="trust"
            checked={trust}
            disabled={form.pending}
            onCheckedChange={(v) => setTrust(v === true)}
            aria-describedby="trust-hint"
          />
          <Label htmlFor="trust" className="type-body font-normal">
            Trust this device for 30 days
          </Label>
        </div>
        <p id="trust-hint" className="-mt-4 pl-6 type-caption text-foreground-3">
          Skips the code here. Your password is still needed.
        </p>
        <AuthSubmit form={form} idle="Verify" busy="Verifying…" disabled={ended} />
      </form>
      <nav aria-label="Other ways to sign in" className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-3">
        <TextButton
          disabled={form.pending}
          onClick={() => {
            setBackup((v) => !v);
            setValue("");
            setError(null);
          }}
        >
          {backup ? "Use your authenticator" : "Use a backup code"}
        </TextButton>
        <TextLink href={withNext("/login", next)}>Back to sign in</TextLink>
      </nav>
    </section>
  );
}
