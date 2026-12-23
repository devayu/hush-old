"use client";

import type { AuthConfigResponse } from "@hush/shared";
import { FingerprintIcon } from "lucide-react";
import * as React from "react";
import { GithubMark } from "@/components/q/github-mark";
import { Button } from "@/components/ui/button";
import { getAuth, githubErrorMessage, postAuth } from "@/lib/auth-request";
import { askPasskey, type PublicKeyCredentialRequestOptionsJSON } from "@/lib/passkey";
import {
  AUTH_DOWN,
  AUTH_LOCKED,
  AUTH_UNKNOWN,
  AuthField,
  AuthHeader,
  AuthSubmit,
  TextLink,
  useAuthForm,
} from "./auth-form";
import { VerifyEmail } from "./verify-email";
import { withNext } from "./with-next";

type ApiState = "ok" | "down" | "degraded";

const INVALID = "Email or password is incorrect.";
const DISABLED = "This account is disabled. Ask the server administrator to re-enable it.";

export function GithubButton({ next, disabled }: { next: string; disabled?: boolean }) {
  const form = useAuthForm();
  async function go() {
    form.setPending(true);
    form.setMessage(null);
    const res = await postAuth<{ url?: string }>("/sign-in/social", {
      provider: "github",
      callbackURL: next,
      errorCallbackURL: withNext("/login", next),
      disableRedirect: true,
    });
    if (res.ok && res.data.url) return window.location.assign(res.data.url);
    if (res.ok || !form.failed(res.error)) form.setMessage(githubErrorMessage(""));
    form.setPending(false);
  }
  return (
    <div className="mt-6 flex flex-col gap-3">
      <Button size="form" className="h-12 w-full" onClick={go} disabled={form.blocked || disabled}>
        <GithubMark />
        {form.pending ? "Opening GitHub…" : "Continue with GitHub"}
      </Button>
      <p role="alert" className="text-center type-body text-destructive-text empty:hidden">
        {form.retry.active ? "Too many attempts. Try again in a minute." : form.message}
      </p>
    </div>
  );
}

function PasskeyButton({ next, disabled }: { next: string; disabled?: boolean }) {
  const form = useAuthForm();
  async function go() {
    form.setPending(true);
    form.setMessage(null);
    const options = await getAuth<PublicKeyCredentialRequestOptionsJSON>("/passkey/generate-authenticate-options");
    if (!options.ok) {
      if (!form.failed(options.error)) form.setMessage(AUTH_UNKNOWN);
      return;
    }
    const answer = await askPasskey(options.data);
    if (!answer.ok) {
      form.setPending(false);
      form.setMessage(answer.message);
      return;
    }
    const res = await postAuth("/passkey/verify-authentication", { response: answer.response });
    if (res.ok) return window.location.assign(next);
    if (form.failed(res.error)) return;
    if (res.error.code === "user_disabled") form.setMessage(DISABLED);
    else if (res.error.status === 401) {
      form.setMessage("That passkey no longer works for hush. Sign in another way, then add a new one.");
    } else form.setMessage(AUTH_UNKNOWN);
  }
  return (
    <div className="mt-6 flex flex-col gap-3">
      <Button size="form" className="h-12 w-full" onClick={go} disabled={form.blocked || disabled}>
        <FingerprintIcon strokeWidth={1.5} />
        {form.pending ? "Waiting for your passkey…" : "Sign in with a passkey"}
      </Button>
      <p role="alert" className="text-center type-body text-pretty text-destructive-text empty:hidden">
        {form.retry.active ? "Too many attempts. Try again in a minute." : form.message}
      </p>
    </div>
  );
}

export function LoginForm({
  next,
  config,
  initialApiState,
  githubError,
}: {
  next: string;
  config: AuthConfigResponse;
  initialApiState: ApiState;
  githubError: string | null;
}) {
  const form = useAuthForm();
  const [apiState, setApiState] = React.useState<ApiState>(initialApiState);
  const [invalid, setInvalid] = React.useState(false);
  const [notice, setNotice] = React.useState(githubError);
  const [unverified, setUnverified] = React.useState<{ email: string; password: string } | null>(null);
  const emailRef = React.useRef<HTMLInputElement>(null);

  // The message was read from the URL once; a reload should not repeat it.
  React.useEffect(() => {
    if (githubError) window.history.replaceState(null, "", withNext("/login", next));
  }, [githubError, next]);

  // While the API is unavailable, re-check every 30 s and re-enable the form when it is back.
  const unavailable = apiState !== "ok";
  React.useEffect(() => {
    if (!unavailable) return;
    const t = setInterval(async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (((await res.json()) as { status?: string }).status === "ok") setApiState("ok");
      } catch {
        // still down
      }
    }, 30_000);
    return () => clearInterval(t);
  }, [unavailable]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (form.blocked || unavailable) return;
    const data = new FormData(e.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    form.setPending(true);
    form.setMessage(null);
    setNotice(null);

    const res = await postAuth<{ twoFactorRedirect?: boolean }>("/sign-in/email", { email, password });
    if (res.ok) {
      window.location.assign(res.data.twoFactorRedirect ? withNext("/login/code", next) : next);
      return;
    }
    const { code, status } = res.error;
    if (code === "EMAIL_NOT_VERIFIED") {
      // The password was right, so this is the person who signed up. Send a fresh code and finish that step.
      await postAuth("/email-otp/send-verification-otp", { email, type: "email-verification" });
      setUnverified({ email, password });
      return;
    }
    if (code === "api_unreachable" || code === "kek_unavailable") {
      form.setPending(false);
      setApiState(code === "kek_unavailable" ? "degraded" : "down");
      return;
    }
    if (form.failed(res.error)) return;
    if (code.toLowerCase() === "user_disabled") form.setMessage(DISABLED);
    else if (status === 400 || status === 401 || status === 403) {
      form.setMessage(INVALID);
      setInvalid(true);
      emailRef.current?.focus();
      emailRef.current?.select();
    } else form.setMessage(AUTH_UNKNOWN);
  }

  function onFieldChange() {
    form.setMessage(null);
    setInvalid(false);
  }

  if (unverified) return <VerifyEmail {...unverified} next={next} />;

  const banner = unavailable ? (apiState === "degraded" ? AUTH_LOCKED : AUTH_DOWN) : notice;
  return (
    <section>
      <AuthHeader title="Sign in to your vault" />

      {banner ? (
        <div
          role="alert"
          className="mb-5 border-l-2 border-l-warning bg-warning-subtle px-3.5 py-3 type-body text-foreground"
        >
          {banner}
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        <AuthField
          ref={emailRef}
          id="email"
          label="Email"
          type="email"
          autoComplete="username"
          placeholder="you@domain.dev"
          required
          readOnly={form.pending}
          aria-invalid={invalid || undefined}
          onChange={onFieldChange}
        />
        <AuthField
          id="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          readOnly={form.pending}
          aria-invalid={invalid || undefined}
          onChange={onFieldChange}
        />
        <AuthSubmit form={form} idle="Sign in" busy="Signing in…" disabled={unavailable} />
      </form>

      <PasskeyButton next={next} disabled={form.pending || unavailable} />
      {config.github ? <GithubButton next={next} disabled={form.pending || unavailable} /> : null}

      {config.email || config.signup ? (
        <nav aria-label="Account help" className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-3">
          {config.email ? <TextLink href="/login/reset">Reset password</TextLink> : null}
          {config.signup ? <TextLink href={withNext("/login/sign-up", next)}>Create an account</TextLink> : null}
        </nav>
      ) : null}
    </section>
  );
}
