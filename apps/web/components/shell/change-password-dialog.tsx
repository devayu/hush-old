"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { revokeMyTokensAction } from "@/app/(app)/[org]/actions";
import { FieldError } from "@/components/q/field-error";
import { useHealth } from "@/components/q/health-provider";
import { PendingLabel } from "@/components/q/pending-label";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { type PasswordErrors, validatePasswordChange } from "@/lib/validation";

type Field = "current" | "next" | "confirm";
type Errors = PasswordErrors;

type ErrorLike = {
  status?: number;
  code?: string;
  error?: { code?: string; retryAfterSeconds?: number };
  retryAfterSeconds?: number;
};

function useCountdown(until: number | null): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (until === null) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * Change password (PLAN decision 20, Better Auth endpoint). The current session
 * stays valid; "Sign out other devices" maps to `revokeOtherSessions`.
 */
export function ChangePasswordDialog({
  open,
  onOpenChange,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: React.RefObject<HTMLElement | null>;
}) {
  const health = useHealth();
  const router = useRouter();
  const ids = React.useId();
  const refs = {
    current: React.useRef<HTMLInputElement>(null),
    next: React.useRef<HTMLInputElement>(null),
    confirm: React.useRef<HTMLInputElement>(null),
  };
  const [values, setValues] = React.useState({ current: "", next: "", confirm: "" });
  const [show, setShow] = React.useState(false);
  const [revokeOthers, setRevokeOthers] = React.useState(true);
  const [revokeTokens, setRevokeTokens] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [pending, setPending] = React.useState(false);
  const [limitedUntil, setLimitedUntil] = React.useState<number | null>(null);
  const [limitedAnnounce, setLimitedAnnounce] = React.useState(0);
  const [unreachable, setUnreachable] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const remaining = useCountdown(limitedUntil);
  React.useEffect(() => {
    if (limitedUntil !== null && remaining === 0) setLimitedUntil(null);
  }, [limitedUntil, remaining]);

  // The plate clears once health reads ok again.
  React.useEffect(() => {
    if (health.status === "ok") setUnreachable(false);
  }, [health.status]);

  const apiDown = unreachable || health.status === "down";
  const limited = limitedUntil !== null;
  const blocked = pending || limited || apiDown;

  function reset() {
    setValues({ current: "", next: "", confirm: "" });
    setShow(false);
    setRevokeOthers(true);
    setRevokeTokens(false);
    setErrors({});
    setFormError(null);
    setPending(false);
  }

  function focusFirst(e: Errors) {
    const first = (["current", "next", "confirm"] as const).find((f) => e[f]);
    if (first) refs[first].current?.focus();
  }

  function onChange(field: Field, value: string) {
    setValues((v) => ({ ...v, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
    setFormError(null);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (blocked) return;
    const errs = validatePasswordChange(values);
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      focusFirst(errs);
      return;
    }
    setPending(true);
    setFormError(null);
    let headerRetry: number | null = null;
    try {
      const { error } = await authClient.changePassword(
        { currentPassword: values.current, newPassword: values.next, revokeOtherSessions: revokeOthers },
        {
          onError: (ctx) => {
            const h = ctx.response.headers.get("x-retry-after") ?? ctx.response.headers.get("retry-after");
            headerRetry = h && Number.isFinite(Number(h)) ? Number(h) : null;
          },
        },
      );
      if (!error) {
        const done = ["Password changed."];
        if (revokeOthers) done.push("Other devices are signed out.");
        let tokensFailed = false;
        if (revokeTokens) {
          // The password is already changed here, so a failure must not read as "nothing happened".
          const res = await revokeMyTokensAction().catch(() => null);
          if (res?.ok) {
            const n = res.data.revoked;
            done.push(n === 0 ? "You had no active API tokens." : `${n} API ${n === 1 ? "token" : "tokens"} revoked.`);
            router.refresh();
          } else tokensFailed = true;
        }
        onOpenChange(false);
        reset();
        toast(done.join(" "));
        if (tokensFailed) toast("Your API tokens still work. Revoke them on the Tokens page.");
        return;
      }
      const err = error as ErrorLike;
      const code = err.error?.code ?? err.code ?? "";
      const status = err.status ?? 0;
      if (status === 429 || code === "rate_limited") {
        const secs = err.error?.retryAfterSeconds ?? err.retryAfterSeconds ?? headerRetry ?? 60;
        setLimitedUntil(Date.now() + secs * 1000);
        setLimitedAnnounce(secs);
      } else if (code === "api_unreachable" || status === 502 || status === 503 || status === 504) {
        setUnreachable(true);
        void health.recheck();
      } else if (status === 401 || code === "INVALID_PASSWORD" || code === "invalid_password") {
        setErrors({ current: "Current password is incorrect." });
        refs.current.current?.focus();
      } else if (code === "PASSWORD_TOO_SHORT") {
        setErrors({ next: "Use at least 12 characters." });
        refs.next.current?.focus();
      } else {
        setFormError("Couldn't change your password. Try again.");
      }
    } catch {
      setUnreachable(true);
      void health.recheck();
    }
    setPending(false);
  }

  const describedBy = (f: Field, helper?: string) =>
    [errors[f] ? `${ids}-${f}-error` : null, helper ?? null].filter(Boolean).join(" ") || undefined;

  const field = (f: Field, label: string, autoComplete: string, helper?: string) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${ids}-${f}`}>{label}</Label>
      <Input
        ref={refs[f]}
        id={`${ids}-${f}`}
        type={show ? "text" : "password"}
        autoComplete={autoComplete}
        value={values[f]}
        readOnly={pending}
        onChange={(e) => onChange(f, e.target.value)}
        aria-invalid={errors[f] ? true : undefined}
        aria-describedby={describedBy(f, helper ? `${ids}-${f}-help` : undefined)}
        className="h-9"
      />
      {helper && !errors[f] ? (
        <p id={`${ids}-${f}-help`} className="type-caption text-foreground-3">
          {helper}
        </p>
      ) : null}
      <FieldError id={`${ids}-${f}-error`}>{errors[f]}</FieldError>
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent
        className="gap-6 p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>You stay signed in here.</DialogDescription>
        </DialogHeader>

        {apiDown ? (
          <div role="alert" className="border border-warning bg-warning-subtle p-3 type-body text-foreground">
            Can&apos;t change your password while the hush API is not responding.
          </div>
        ) : null}

        <form id={`${ids}-form`} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {field("current", "Current password", "current-password")}
          {field("next", "New password", "new-password", "At least 12 characters.")}
          {field("confirm", "Confirm new password", "new-password")}

          <div className="flex flex-col gap-3 pt-1">
            <div className="flex items-center gap-2">
              <Checkbox
                id={`${ids}-show`}
                checked={show}
                onCheckedChange={(v) => setShow(v === true)}
                disabled={pending}
              />
              <Label htmlFor={`${ids}-show`} className="type-body font-normal">
                Show passwords
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id={`${ids}-revoke`}
                checked={revokeOthers}
                onCheckedChange={(v) => setRevokeOthers(v === true)}
                disabled={pending}
              />
              <Label htmlFor={`${ids}-revoke`} className="type-body font-normal">
                Sign out other devices
              </Label>
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id={`${ids}-tokens`}
                checked={revokeTokens}
                onCheckedChange={(v) => setRevokeTokens(v === true)}
                disabled={pending}
                aria-describedby={`${ids}-tokens-help`}
                className="mt-0.5"
              />
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${ids}-tokens`} className="type-body font-normal">
                  Revoke my API tokens
                </Label>
                <p id={`${ids}-tokens-help`} className="type-caption text-foreground-3">
                  CI and CLIs using them stop working.
                </p>
              </div>
            </div>
          </div>

          {limited ? (
            <p role="alert" className="type-body text-destructive-text text-pretty">
              <span aria-hidden="true">
                Too many attempts. Try again in <span className="tabular-nums">{remaining}</span>{" "}
                {remaining === 1 ? "second" : "seconds"}.
              </span>
              <span className="sr-only">Too many attempts. Try again in {limitedAnnounce} seconds.</span>
            </p>
          ) : null}
          {formError ? (
            <p role="alert" className="type-body text-destructive-text">
              {formError}
            </p>
          ) : null}
        </form>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary" size="form" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="submit"
            form={`${ids}-form`}
            variant="primary"
            size="form"
            disabled={blocked}
            aria-busy={pending}
          >
            <PendingLabel pending={pending} idle="Change password" busy="Changing…" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
