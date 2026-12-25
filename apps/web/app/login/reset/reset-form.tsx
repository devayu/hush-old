"use client";

import * as React from "react";
import { postAuth } from "@/lib/auth-request";
import { PASSWORD_MIN_LENGTH } from "@/lib/validation";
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
import { finishSignIn } from "../verify-email";

type Errors = { email?: string; code?: string; password?: string };

export function ResetForm({ signedInAs, hasPassword }: { signedInAs: string | null; hasPassword: boolean }) {
  const form = useAuthForm();
  const [email, setEmail] = React.useState(signedInAs ?? "");
  const [sent, setSent] = React.useState(false);
  const [code, setCode] = React.useState("");
  const [errors, setErrors] = React.useState<Errors>({});
  const refs = {
    email: React.useRef<HTMLInputElement>(null),
    code: React.useRef<HTMLInputElement>(null),
    password: React.useRef<HTMLInputElement>(null),
  };
  React.useEffect(() => {
    if (sent) refs.code.current?.focus();
  }, [sent, refs.code]);

  function reject(e: Errors) {
    setErrors(e);
    refs[e.email ? "email" : e.code ? "code" : "password"].current?.focus();
  }

  async function request(e: React.FormEvent) {
    e.preventDefault();
    if (form.blocked) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return reject({ email: "Enter an email like you@domain.dev." });
    form.setPending(true);
    form.setMessage(null);
    const res = await postAuth("/email-otp/request-password-reset", { email: email.trim() });
    if (!res.ok) {
      if (!form.failed(res.error)) form.setMessage(AUTH_UNKNOWN);
      return;
    }
    form.setPending(false);
    setSent(true);
  }

  async function reset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (form.blocked) return;
    const password = String(new FormData(e.currentTarget).get("new-password") ?? "");
    const errs: Errors = {};
    if (digits(code).length !== 6) errs.code = "Enter the 6-digit code from the email.";
    if (password.length < PASSWORD_MIN_LENGTH) errs.password = "Use at least 12 characters.";
    if (errs.code || errs.password) return reject(errs);
    form.setPending(true);
    form.setMessage(null);
    const res = await postAuth("/email-otp/reset-password", { email: email.trim(), otp: digits(code), password });
    if (res.ok) return finishSignIn(email.trim(), password, "/");
    if (form.failed(res.error)) return;
    if (res.error.code === "OTP_EXPIRED") reject({ code: "This code expired. Start over to get a new one." });
    else if (res.error.code === "TOO_MANY_ATTEMPTS") {
      reject({ code: "Too many wrong codes. Start over to get a new one." });
    } else if (res.error.code === "PASSWORD_TOO_LONG") reject({ password: "Use at most 128 characters." });
    else if (res.error.status === 400) reject({ code: "Code is incorrect." });
    else form.setMessage(AUTH_UNKNOWN);
  }

  const back = signedInAs ? (
    <TextLink href="/">Back to projects</TextLink>
  ) : (
    <TextLink href="/login">Back to sign in</TextLink>
  );

  if (!sent) {
    return (
      <section>
        <AuthHeader title={hasPassword ? "Reset your password" : "Set a password"}>
          We&apos;ll email you a 6-digit code.
        </AuthHeader>
        <form method="post" onSubmit={request} noValidate className="flex flex-col gap-5">
          <AuthField
            ref={refs.email}
            id="email"
            label="Email"
            type="email"
            autoComplete="username"
            placeholder="you@domain.dev"
            value={email}
            readOnly={form.pending || signedInAs !== null}
            error={errors.email}
            onChange={(e) => {
              setEmail(e.target.value);
              setErrors({});
            }}
          />
          <AuthSubmit form={form} idle="Email me a code" busy="Sending…" />
        </form>
        <p className="mt-6 text-center">{back}</p>
      </section>
    );
  }

  return (
    <section>
      <AuthHeader title={hasPassword ? "Choose a new password" : "Set a password"}>
        If {email.trim()} has an account, a code is on its way. It works for 10 minutes.
      </AuthHeader>
      <form method="post" onSubmit={reset} noValidate className="flex flex-col gap-5">
        <CodeField
          ref={refs.code}
          id="code"
          label="Emailed code"
          value={code}
          readOnly={form.pending}
          error={errors.code}
          onChange={(e) => {
            setCode(e.target.value);
            setErrors((v) => ({ ...v, code: undefined }));
          }}
        />
        <AuthField
          ref={refs.password}
          id="new-password"
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters."
          readOnly={form.pending}
          error={errors.password}
          onChange={() => setErrors((v) => ({ ...v, password: undefined }))}
        />
        <p className="type-caption text-foreground-3">
          This signs out every device and removes your API tokens and passkeys.
        </p>
        <AuthSubmit form={form} idle="Save password" busy="Saving…" />
      </form>
      <nav aria-label="Other steps" className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-3">
        <TextButton
          disabled={form.pending}
          onClick={() => {
            setSent(false);
            setCode("");
            setErrors({});
            form.setMessage(null);
          }}
        >
          Start over
        </TextButton>
        {back}
      </nav>
    </section>
  );
}
