"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { PixelIcon } from "@/components/q/pixel-icon";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AuthFailure } from "@/lib/auth-request";

export const AUTH_DOWN = "Sign-in is unavailable because the hush API is not responding. Try again in a minute.";
export const AUTH_LOCKED =
  "The API is running but can't decrypt secrets. Reads and writes are blocked until the key check passes.";
export const AUTH_DISABLED = "This account is disabled. Ask the server administrator to re-enable it.";
export const AUTH_UNKNOWN = "That didn't work. Try again.";

/** Pending, rate-limit and message state shared by every form on the login pages. */
export function useAuthForm() {
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const retry = useRetryAfter();
  return {
    pending,
    setPending,
    message,
    setMessage,
    retry,
    blocked: pending || retry.active,
    /** Shows failures every form can hit. Returns false when the caller should word it. */
    failed(e: AuthFailure): boolean {
      setPending(false);
      if (e.code === "rate_limited") retry.start(e.retryAfterSeconds ?? 60);
      else if (e.code === "api_unreachable") setMessage(AUTH_DOWN);
      else if (e.code === "kek_unavailable") setMessage(AUTH_LOCKED);
      else return false;
      return true;
    },
  };
}

export function AuthHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="mb-8 flex flex-col items-center gap-5 text-center">
      <span className="inline-flex items-center gap-2 type-pixel-33 text-primary dark:text-foreground">
        <PixelIcon name="lock" className="size-7" />
        hush
      </span>
      <h1 className="text-[28px] leading-tight font-medium tracking-[-0.04em] text-balance sm:text-[34px]">{title}</h1>
      {children ? (
        <p className="-mt-2 type-body text-foreground-2 text-balance [overflow-wrap:anywhere]">{children}</p>
      ) : null}
    </header>
  );
}

const WELL = "h-12 border-transparent bg-[#e6eaf8] px-3.5 dark:bg-surface";

/** Label, 48px input, then an error or a hint. Password fields get a show/hide button. */
export function AuthField({
  label,
  action,
  hint,
  error,
  id,
  type,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "id"> & {
  id: string;
  label: string;
  action?: React.ReactNode;
  hint?: string;
  error?: string | null;
}) {
  const [shown, setShown] = React.useState(false);
  const password = type === "password";
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-4">
        <Label htmlFor={id}>{label}</Label>
        {action}
      </div>
      <div className="relative">
        <Input
          id={id}
          name={id}
          type={password && shown ? "text" : type}
          className={password ? `${WELL} pr-11` : WELL}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          {...props}
        />
        {password ? (
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-1/2 right-1 -translate-y-1/2"
            aria-label={shown ? "Hide password" : "Show password"}
            aria-pressed={shown}
            onClick={() => setShown((v) => !v)}
          >
            {shown ? <EyeOffIcon strokeWidth={1.5} /> : <EyeIcon strokeWidth={1.5} />}
          </Button>
        ) : null}
      </div>
      {hint && !error ? (
        <p id={`${id}-hint`} className="type-caption text-foreground-3">
          {hint}
        </p>
      ) : null}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

/** Six digits, with the phone keypad and one-time-code autofill. */
export function CodeField(props: Omit<React.ComponentProps<typeof AuthField>, "type">) {
  return (
    <AuthField
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={7}
      spellCheck={false}
      placeholder="123456"
      {...props}
    />
  );
}

/** Codes are often pasted as "123 456". */
export const digits = (v: string) => v.replace(/\D/g, "");

export function AuthSubmit({
  form,
  idle,
  busy,
  disabled,
}: {
  form: ReturnType<typeof useAuthForm>;
  idle: string;
  busy: string;
  disabled?: boolean;
}) {
  return (
    <>
      <Button
        type="submit"
        variant="primary"
        size="form"
        className="mt-2 h-12 w-full"
        disabled={form.blocked || disabled}
        aria-busy={form.pending}
      >
        <PendingLabel pending={form.pending} idle={idle} busy={busy} />
      </Button>
      <div role="alert" className="text-center type-body text-destructive-text text-pretty empty:hidden">
        {form.retry.active ? (
          <RetryAfterMessage remaining={form.retry.remaining} announced={form.retry.announced} />
        ) : (
          form.message
        )}
      </div>
    </>
  );
}

const TEXT_LINK =
  "type-body text-primary underline decoration-1 underline-offset-4 hover:decoration-2 dark:text-foreground";

export function TextLink(props: React.ComponentProps<typeof Link>) {
  return <Link {...props} className={TEXT_LINK} />;
}

export function TextButton(props: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={`${TEXT_LINK} disabled:text-foreground-3 disabled:no-underline dark:disabled:text-foreground-3`}
    />
  );
}
