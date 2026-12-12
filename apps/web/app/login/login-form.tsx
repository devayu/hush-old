"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import * as React from "react";
import { BlockLoader } from "@/components/q/block-loader";
import { PixelIcon } from "@/components/q/pixel-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

type ApiState = "ok" | "down" | "degraded";

type Status =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "invalid" }
  | { kind: "rate_limited"; until: number; announced: number }
  | { kind: "disabled" }
  | { kind: "unavailable"; reason: "down" | "degraded" }
  | { kind: "error" };

const COPY = {
  invalid: "Email or password is incorrect.",
  disabled: "This account is disabled. Ask the server administrator to re-enable it.",
  down: "Sign-in is unavailable because the hush API is not responding. Try again in a minute.",
  degraded: "The API is running but can't decrypt secrets. Reads and writes are blocked until the key check passes.",
  error: "Something went wrong. Try again.",
} as const;

type ErrorLike = {
  status?: number;
  code?: string;
  error?: { code?: string; retryAfterSeconds?: number };
  retryAfterSeconds?: number;
};

function classify(err: ErrorLike, headerRetry: number | null): Status {
  const code = err.error?.code ?? err.code;
  const status = err.status ?? 0;
  if (status === 429 || code === "rate_limited") {
    const secs = err.error?.retryAfterSeconds ?? err.retryAfterSeconds ?? headerRetry ?? 60;
    return { kind: "rate_limited", until: Date.now() + secs * 1000, announced: secs };
  }
  if (code === "user_disabled" || code === "USER_DISABLED") return { kind: "disabled" };
  if (code === "kek_unavailable") return { kind: "unavailable", reason: "degraded" };
  if (code === "api_unreachable" || status === 502 || status === 503 || status === 504) {
    return { kind: "unavailable", reason: "down" };
  }
  if (status === 400 || status === 401 || status === 403) return { kind: "invalid" };
  return { kind: "error" };
}

function useNow(active: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function LoginForm({ next, initialApiState }: { next: string; initialApiState: ApiState }) {
  const [status, setStatus] = React.useState<Status>(
    initialApiState === "ok" ? { kind: "idle" } : { kind: "unavailable", reason: initialApiState },
  );
  const [showPassword, setShowPassword] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const errorId = React.useId();

  const limited = status.kind === "rate_limited";
  const now = useNow(limited);
  const remaining = limited ? Math.max(0, Math.ceil((status.until - now) / 1000)) : 0;
  React.useEffect(() => {
    if (limited && remaining === 0) setStatus({ kind: "idle" });
  }, [limited, remaining]);

  // While the API is unavailable, re-check every 30 s and re-enable the form when it is back.
  const unavailable = status.kind === "unavailable";
  React.useEffect(() => {
    if (!unavailable) return;
    const t = setInterval(async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const body = (await res.json()) as { status?: string };
        if (body.status === "ok") setStatus({ kind: "idle" });
      } catch {
        // still down
      }
    }, 30_000);
    return () => clearInterval(t);
  }, [unavailable]);

  const submitting = status.kind === "submitting";
  const invalid = status.kind === "invalid";
  const blocked = submitting || limited || unavailable || status.kind === "disabled";

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (blocked) return;
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    setStatus({ kind: "submitting" });

    let headerRetry: number | null = null;
    let next_: Status;
    try {
      const { error } = await authClient.signIn.email(
        { email, password },
        {
          onError: (ctx) => {
            const h = ctx.response.headers.get("x-retry-after") ?? ctx.response.headers.get("retry-after");
            headerRetry = h && Number.isFinite(Number(h)) ? Number(h) : null;
          },
        },
      );
      if (!error) {
        window.location.assign(next);
        return;
      }
      next_ = classify(error as ErrorLike, headerRetry);
    } catch {
      next_ = { kind: "unavailable", reason: "down" };
    }
    setStatus(next_);
    if (next_.kind === "invalid") {
      emailRef.current?.focus();
      emailRef.current?.select();
    }
  }

  // A change to either field clears a wrong-credentials or disabled message.
  function onFieldChange() {
    if (status.kind === "invalid" || status.kind === "disabled" || status.kind === "error") {
      setStatus({ kind: "idle" });
    }
  }

  let message: React.ReactNode = null;
  if (invalid) message = COPY.invalid;
  else if (status.kind === "disabled") message = COPY.disabled;
  else if (status.kind === "error") message = COPY.error;
  else if (limited) {
    message = (
      <>
        <span aria-hidden="true">
          Too many sign-in attempts. Try again in <span className="tabular-nums">{remaining}</span>{" "}
          {remaining === 1 ? "second" : "seconds"}.
        </span>
        <span className="sr-only">Too many sign-in attempts. Try again in {status.announced} seconds.</span>
      </>
    );
  }

  return (
    <section aria-labelledby="sign-in-title" className="flex flex-col">
      <header className="mb-8 flex flex-col items-center gap-5 text-center">
        <span className="inline-flex items-center gap-2 type-pixel-33 text-primary dark:text-foreground">
          <PixelIcon name="lock" className="size-7" />
          hush
        </span>
        <h1 id="sign-in-title" className="text-[28px] leading-tight font-medium tracking-[-0.04em] sm:text-[34px]">
          Sign in to your vault
        </h1>
      </header>

      {unavailable ? (
        <div
          role="alert"
          className="mb-5 border-l-2 border-l-warning bg-warning-subtle px-3.5 py-3 type-body text-foreground"
        >
          {COPY[status.reason]}
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="flex flex-col gap-5" aria-describedby={message ? errorId : undefined}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            ref={emailRef}
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            placeholder="you@domain.dev"
            required
            readOnly={submitting}
            className="h-12 border-transparent bg-[#e6eaf8] dark:bg-surface px-3.5"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            onChange={onFieldChange}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              readOnly={submitting}
              className="h-12 border-transparent bg-[#e6eaf8] dark:bg-surface pr-11 pl-3.5"
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? errorId : undefined}
              onChange={onFieldChange}
            />
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-1/2 right-1 -translate-y-1/2"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOffIcon strokeWidth={1.5} /> : <EyeIcon strokeWidth={1.5} />}
            </Button>
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="form"
          className="mt-2 h-12 w-full"
          disabled={blocked}
          aria-busy={submitting}
        >
          {submitting ? (
            <>
              <BlockLoader />
              Signing in…
            </>
          ) : (
            "Sign in"
          )}
        </Button>

        {message ? (
          <p id={errorId} role="alert" className="text-center type-body text-destructive-text text-pretty">
            {message}
          </p>
        ) : null}
      </form>
    </section>
  );
}
