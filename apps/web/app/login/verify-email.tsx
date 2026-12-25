"use client";

import * as React from "react";
import { postAuth } from "@/lib/auth-request";
import { AUTH_UNKNOWN, AuthHeader, AuthSubmit, CodeField, digits, TextButton, useAuthForm } from "./auth-form";
import { withNext } from "./with-next";

const RESEND_WAIT_SECONDS = 30;

/** Signs in with a password the person just typed or set. Leaves the page unless it fails. */
export async function finishSignIn(email: string, password: string, next: string) {
  const res = await postAuth<{ twoFactorRedirect?: boolean }>("/sign-in/email", { email, password });
  if (!res.ok) window.location.assign(withNext("/login", next));
  else window.location.assign(res.data.twoFactorRedirect ? withNext("/login/code", next) : next);
}

/** Second step of sign-up. The password stays in memory: the API checks it together with the code. */
export function VerifyEmail({ email, password, next }: { email: string; password: string; next: string }) {
  const form = useAuthForm();
  const codeRef = React.useRef<HTMLInputElement>(null);
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [wait, setWait] = React.useState(RESEND_WAIT_SECONDS);
  const [resent, setResent] = React.useState(false);

  React.useEffect(() => codeRef.current?.focus(), []);
  React.useEffect(() => {
    if (wait === 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  function reject(text: string) {
    setError(text);
    codeRef.current?.focus();
    codeRef.current?.select();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.blocked) return;
    if (digits(code).length !== 6) return reject("Enter the 6-digit code from the email.");
    form.setPending(true);
    form.setMessage(null);
    const res = await postAuth("/email-otp/verify-email", { email, password, otp: digits(code) });
    if (res.ok) return finishSignIn(email, password, next);
    if (form.failed(res.error)) return;
    if (res.error.code === "OTP_EXPIRED") reject("This code expired. Send a new one.");
    else if (res.error.code === "TOO_MANY_ATTEMPTS") reject("Too many wrong codes. Send a new one.");
    else if (res.error.status === 400) reject("Code is incorrect.");
    else form.setMessage(AUTH_UNKNOWN);
  }

  async function resend() {
    setWait(RESEND_WAIT_SECONDS);
    setResent(false);
    setError(null);
    const res = await postAuth("/email-otp/send-verification-otp", { email, type: "email-verification" });
    if (res.ok) setResent(true);
    else if (!form.failed(res.error)) form.setMessage("Couldn't send a new code. Try again.");
    codeRef.current?.focus();
  }

  return (
    <section>
      <AuthHeader title="Check your email">
        We emailed {email}. Enter the 6-digit code to finish. It works for 10 minutes.
      </AuthHeader>
      <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <CodeField
          ref={codeRef}
          id="code"
          label="Emailed code"
          value={code}
          readOnly={form.pending}
          error={error}
          onChange={(e) => {
            setCode(e.target.value);
            setError(null);
            form.setMessage(null);
          }}
        />
        <AuthSubmit form={form} idle="Confirm email" busy="Confirming…" />
        <p className="text-center">
          <TextButton onClick={resend} disabled={wait > 0 || form.blocked}>
            {wait > 0 ? <span className="tabular-nums">Send a new code in {wait}s</span> : "Send a new code"}
          </TextButton>
          <span role="status" className="sr-only">
            {resent ? "New code sent." : ""}
          </span>
        </p>
      </form>
    </section>
  );
}
