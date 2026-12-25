"use client";

import type { AuthConfigResponse } from "@hush/shared";
import * as React from "react";
import { postAuth } from "@/lib/auth-request";
import { PASSWORD_MIN_LENGTH } from "@/lib/validation";
import { AUTH_UNKNOWN, AuthField, AuthHeader, AuthSubmit, TextLink, useAuthForm } from "../auth-form";
import { GithubButton } from "../login-form";
import { finishSignIn, VerifyEmail } from "../verify-email";
import { withNext } from "../with-next";
import { BotCheck, type BotCheckHandle } from "./bot-check";

type Errors = { email?: string; password?: string };

export function SignUpForm({ next, config }: { next: string; config: AuthConfigResponse }) {
  const form = useAuthForm();
  const [errors, setErrors] = React.useState<Errors>({});
  const [sent, setSent] = React.useState<{ email: string; password: string } | null>(null);
  const botCheck = React.useRef<BotCheckHandle>(null);
  const refs = { email: React.useRef<HTMLInputElement>(null), password: React.useRef<HTMLInputElement>(null) };

  function reject(e: Errors) {
    setErrors(e);
    refs[e.email ? "email" : "password"].current?.focus();
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (form.blocked) return;
    const data = new FormData(e.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const errs: Errors = {};
    if (!/^\S+@\S+\.\S+$/.test(email)) errs.email = "Enter an email like you@domain.dev.";
    if (password.length < PASSWORD_MIN_LENGTH) errs.password = "Use at least 12 characters.";
    if (errs.email || errs.password) return reject(errs);

    form.setPending(true);
    form.setMessage(null);
    const passed = config.botCheck ? await botCheck.current?.token() : undefined;
    if (passed === null) {
      form.setPending(false);
      return form.setMessage("The bot check didn't finish. If you block scripts, allow this page, then try again.");
    }
    const res = await postAuth<{ token: string | null }>("/sign-up/email", {
      email,
      password,
      name: email.split("@")[0],
      botCheck: passed,
    });
    // Each answer works once, so a second try needs a new one.
    if (!res.ok) botCheck.current?.reset();
    if (res.ok) {
      if (config.email) setSent({ email, password });
      else await finishSignIn(email, password, next);
      return;
    }
    if (form.failed(res.error)) return;
    const { code } = res.error;
    if (code === "INVALID_EMAIL") reject({ email: "Enter an email like you@domain.dev." });
    else if (code === "PASSWORD_TOO_SHORT") reject({ password: "Use at least 12 characters." });
    else if (code === "PASSWORD_TOO_LONG") reject({ password: "Use at most 128 characters." });
    else if (code === "signup_closed" || code === "EMAIL_PASSWORD_SIGN_UP_DISABLED") {
      form.setMessage("New sign-ups are closed.");
    } else if (code === "bot_check_failed") form.setMessage("The bot check didn't pass. Try again.");
    else if (code === "bot_check_unavailable") form.setMessage("The bot check isn't answering. Try again in a minute.");
    else form.setMessage(AUTH_UNKNOWN);
  }

  if (sent) return <VerifyEmail {...sent} next={next} />;

  return (
    <section>
      <AuthHeader title="Create your vault" />
      <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <AuthField
          ref={refs.email}
          id="email"
          label="Email"
          type="email"
          autoComplete="username"
          placeholder="you@domain.dev"
          readOnly={form.pending}
          error={errors.email}
          onChange={() => setErrors((v) => ({ ...v, email: undefined }))}
        />
        <AuthField
          ref={refs.password}
          id="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters."
          readOnly={form.pending}
          error={errors.password}
          onChange={() => setErrors((v) => ({ ...v, password: undefined }))}
        />
        {config.botCheck ? <BotCheck ref={botCheck} siteKey={config.botCheck} /> : null}
        <AuthSubmit form={form} idle="Create account" busy="Creating…" />
      </form>
      {config.github ? <GithubButton next={next} disabled={form.pending} /> : null}
      <p className="mt-6 text-center type-body text-foreground-2">
        Already have an account? <TextLink href={withNext("/login", next)}>Sign in</TextLink>
      </p>
    </section>
  );
}
