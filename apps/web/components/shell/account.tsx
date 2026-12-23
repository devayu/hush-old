"use client";

import type { MeResponse } from "@hush/shared";
import { CheckIcon, FingerprintIcon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { type Proof, passkeyConfirmOptionsAction, sendConfirmCodeAction } from "@/app/(app)/[org]/actions";
import { FieldError } from "@/components/q/field-error";
import { UNREACHABLE_TOAST } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { askPasskey } from "@/lib/passkey";

type Security = NonNullable<MeResponse["security"]>;
export type Account = {
  name: string;
  email: string;
  security: Security;
  githubEnabled: boolean;
  emailEnabled: boolean;
};

const AccountContext = React.createContext<Account | null>(null);
export const AccountProvider = AccountContext.Provider;
/** Null while the API is down. */
export const useAccount = () => React.useContext(AccountContext);

export type ProofErrors = { password?: string; code?: string; passkey?: string };

/**
 * Asks for what `confirm.check` in the API wants: an authenticator code when one is set up, else the
 * password, else an emailed code. A passkey replaces whichever it is. `both` adds the password on top, for the
 * steps where Better Auth checks it itself.
 */
export function useProof({ both = false } = {}) {
  const account = useAccount();
  const security = account?.security ?? { twoFactor: false, password: true, github: false, passkey: false };
  const [passkey, setPasskey] = React.useState<Record<string, unknown> | null>(null);
  const byCode = security.twoFactor || !security.password;
  const needsCode = byCode && !passkey;
  const needsPassword = security.password && (both || (!byCode && !passkey));
  const [values, setValues] = React.useState({ password: "", code: "" });
  const [errors, setErrors] = React.useState<ProofErrors>({});
  const passwordRef = React.useRef<HTMLInputElement>(null);
  const codeRef = React.useRef<HTMLInputElement>(null);

  function reject(e: ProofErrors) {
    setErrors(e);
    if (e.password) passwordRef.current?.focus();
    else if (e.code) codeRef.current?.focus();
  }

  return {
    needsCode,
    needsPassword,
    /** Whether a passkey can stand in for the field shown. */
    canUsePasskey: security.passkey && !passkey && (byCode || !both),
    confirmed: passkey !== null,
    byEmail: !security.twoFactor && !security.password,
    email: account?.email ?? "",
    values,
    errors,
    refs: { password: passwordRef, code: codeRef },
    set(field: "password" | "code", v: string) {
      setValues((s) => ({ ...s, [field]: v }));
      setErrors((s) => ({ ...s, [field]: undefined }));
    },
    reject,
    async askPasskey() {
      setErrors({});
      const options = await passkeyConfirmOptionsAction().catch(() => null);
      if (!options) return toast(UNREACHABLE_TOAST);
      if (!options.ok) return setErrors({ passkey: options.error.message });
      const answer = await askPasskey(options.data);
      if (!answer.ok) return setErrors({ passkey: answer.message });
      setPasskey({ ...answer.response });
    },
    reset() {
      setPasskey(null);
      setValues({ password: "", code: "" });
      setErrors({});
    },
    /** Empty-field messages, without showing them. */
    missing(): ProofErrors {
      return {
        password: needsPassword && !values.password ? "Enter your password." : undefined,
        code: needsCode && !values.code.trim() ? "Enter your code." : undefined,
      };
    },
    body(): Proof {
      const code = values.code.trim();
      return {
        ...(passkey ? { passkey } : {}),
        ...(needsPassword ? { password: values.password } : {}),
        // "123 456" from an authenticator app; backup codes keep their dash.
        ...(needsCode ? { code: /^[\d\s]+$/.test(code) ? code.replace(/\s/g, "") : code } : {}),
      };
    },
    /** True when the failure was about the password or code and is now shown on its field. */
    failed(code: string): boolean {
      if (code === "invalid_passkey") setErrors({ passkey: "Use your passkey again to confirm." });
      else if (code === "invalid_password" || code === "INVALID_PASSWORD")
        reject({ password: "Password is incorrect." });
      else if (code === "invalid_code") {
        reject({ code: security.twoFactor ? "Code is incorrect or already used." : "Code is incorrect or expired." });
      } else return false;
      // The API takes each passkey answer once, so the next try needs a new one.
      setPasskey(null);
      return true;
    },
  };
}

export type ProofState = ReturnType<typeof useProof>;

export function ProofFields({
  proof,
  disabled,
  passwordHint,
}: {
  proof: ProofState;
  disabled?: boolean;
  passwordHint?: string;
}) {
  const id = React.useId();
  const [sent, setSent] = React.useState<"no" | "sending" | "yes">("no");
  const [asking, setAsking] = React.useState(false);
  const confirmedRef = React.useRef<HTMLParagraphElement>(null);
  // The button that had the focus is gone by now.
  React.useEffect(() => {
    if (proof.confirmed) confirmedRef.current?.focus();
  }, [proof.confirmed]);

  async function askForPasskey() {
    setAsking(true);
    await proof.askPasskey();
    setAsking(false);
  }

  async function sendCode() {
    setSent("sending");
    // Also clears an old error, which would hide "Sent to" below. A new code replaces the last one.
    proof.set("code", "");
    const res = await sendConfirmCodeAction().catch(() => null);
    setSent(res?.ok ? "yes" : "no");
    if (res?.ok) proof.refs.code.current?.focus();
    else if (res?.error.status === 429) proof.reject({ code: "Too many codes sent. Try again in a few minutes." });
    else toast(UNREACHABLE_TOAST);
  }

  const codeHint = !proof.byEmail
    ? "From your authenticator app, or a backup code."
    : sent === "yes"
      ? `Sent to ${proof.email}. It works for 10 minutes.`
      : `We'll email it to ${proof.email}.`;

  return (
    <>
      {proof.needsPassword ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-password`}>Your password</Label>
          <Input
            ref={proof.refs.password}
            id={`${id}-password`}
            type="password"
            autoComplete="current-password"
            value={proof.values.password}
            readOnly={disabled}
            aria-invalid={proof.errors.password ? true : undefined}
            aria-describedby={proof.errors.password || passwordHint ? `${id}-password-note` : undefined}
            onChange={(e) => proof.set("password", e.target.value)}
          />
          {proof.errors.password ? (
            <FieldError id={`${id}-password-note`}>{proof.errors.password}</FieldError>
          ) : passwordHint ? (
            <p id={`${id}-password-note`} className="type-caption text-foreground-3">
              {passwordHint}
            </p>
          ) : null}
        </div>
      ) : null}
      {proof.needsCode ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-code`}>{proof.byEmail ? "Emailed code" : "Authenticator code"}</Label>
          <div className="flex gap-4">
            <Input
              ref={proof.refs.code}
              id={`${id}-code`}
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="123456"
              className="tabular-nums"
              value={proof.values.code}
              readOnly={disabled}
              aria-invalid={proof.errors.code ? true : undefined}
              aria-describedby={`${id}-code-note`}
              onChange={(e) => proof.set("code", e.target.value)}
            />
            {proof.byEmail ? (
              <Button size="form" onClick={sendCode} disabled={disabled || sent === "sending"}>
                {sent === "no" ? "Email me a code" : sent === "sending" ? "Sending…" : "Send again"}
              </Button>
            ) : null}
          </div>
          {proof.errors.code ? (
            <FieldError id={`${id}-code-note`}>{proof.errors.code}</FieldError>
          ) : (
            <p id={`${id}-code-note`} role="status" className="type-caption text-foreground-3 [overflow-wrap:anywhere]">
              {codeHint}
            </p>
          )}
        </div>
      ) : null}
      {proof.canUsePasskey ? (
        <div className="flex flex-col items-start gap-2">
          <Button
            size="form"
            onClick={askForPasskey}
            disabled={disabled || asking}
            aria-describedby={proof.errors.passkey ? `${id}-passkey-note` : undefined}
          >
            <FingerprintIcon strokeWidth={1.5} />
            {asking ? "Waiting for your passkey…" : "Use a passkey instead"}
          </Button>
          <FieldError id={`${id}-passkey-note`}>{proof.errors.passkey}</FieldError>
        </div>
      ) : null}
      <p
        ref={confirmedRef}
        role="status"
        tabIndex={-1}
        className="flex items-center gap-2 type-body text-foreground-2 outline-none empty:hidden"
      >
        {proof.confirmed ? (
          <>
            <CheckIcon strokeWidth={1.5} className="size-4" />
            Confirmed with your passkey.
          </>
        ) : null}
      </p>
    </>
  );
}
