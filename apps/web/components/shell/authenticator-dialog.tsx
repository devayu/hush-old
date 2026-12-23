"use client";

import { CheckIcon, CopyIcon, DownloadIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { encode } from "uqr";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { Button } from "@/components/ui/button";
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
import { type AuthFailure, postAuth } from "@/lib/auth-request";
import { ProofFields, useAccount, useProof } from "./account";

type Step =
  | { kind: "setup" }
  | { kind: "scan"; uri: string; codes: string[] }
  | { kind: "codes"; codes: string[]; fresh: boolean }
  | { kind: "manage" }
  | { kind: "new-codes" }
  | { kind: "turn-off" };

const UNREACHABLE = "Couldn't reach the hush API. Nothing was changed.";

/** Always black on white: scanners fail on inverted codes, so this ignores the theme. */
function QrCode({ uri }: { uri: string }) {
  const { data, size } = React.useMemo(() => encode(uri, { border: 3 }), [uri]);
  const path = data
    .flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : "")))
    .filter(Boolean)
    .join("");
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="QR code for your authenticator app"
      shapeRendering="crispEdges"
      className="mx-auto size-48 bg-white text-black"
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}

function useCopied() {
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  async function copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      return true;
    } catch {
      toast("Clipboard unavailable. Select the text and copy it.");
      return false;
    }
  }
  return { copied, copy };
}

/** Set up, replace backup codes, or turn off. Codes and the key live only in this component's state. */
export function AuthenticatorDialog({
  open,
  onOpenChange,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: React.RefObject<HTMLElement | null>;
}) {
  const on = useAccount()?.security.twoFactor ?? false;
  const [step, setStep] = React.useState<Step | null>(null);
  const [pending, setPending] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [warned, setWarned] = React.useState(false);
  const router = useRouter();
  const current: Step = step ?? { kind: on ? "manage" : "setup" };

  function close() {
    onOpenChange(false);
  }

  function requestClose() {
    if (pending) return;
    if (current.kind === "codes" && !saved && !warned) {
      setWarned(true);
      return;
    }
    close();
  }

  function showCodes(codes: string[], fresh: boolean) {
    setSaved(false);
    setWarned(false);
    setStep({ kind: "codes", codes, fresh });
  }

  return (
    <Dialog open={open} onOpenChange={(v) => (v ? onOpenChange(true) : requestClose())}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-6 overflow-y-auto p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocusTo.current?.focus();
          setStep(null);
        }}
      >
        {current.kind === "setup" ? (
          <ProofStep
            title="Set up authenticator"
            body="Sign-in will ask for a code from your phone after your password. You need an app such as 1Password, Google Authenticator or Authy."
            submit="Continue"
            busy="Checking…"
            path="/two-factor/enable"
            onPending={setPending}
            onDone={(d) => setStep({ kind: "scan", uri: String(d.totpURI), codes: d.backupCodes ?? [] })}
          />
        ) : null}
        {current.kind === "scan" ? (
          <ScanStep
            uri={current.uri}
            onPending={setPending}
            onDone={() => {
              showCodes(current.codes, true);
              router.refresh();
            }}
            onRestart={() => setStep({ kind: "setup" })}
          />
        ) : null}
        {current.kind === "codes" ? (
          <CodesStep
            codes={current.codes}
            fresh={current.fresh}
            warned={warned && !saved}
            onSaved={() => setSaved(true)}
            onDone={requestClose}
          />
        ) : null}
        {current.kind === "manage" ? (
          <>
            <DialogHeader>
              <DialogTitle>Authenticator is on</DialogTitle>
              <DialogDescription>
                Sign-in, new API tokens and password changes ask for a code. Backup codes work if you lose your phone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button size="form" onClick={() => setStep({ kind: "new-codes" })}>
                Get new backup codes
              </Button>
              <Button variant="destructive-ghost" size="form" onClick={() => setStep({ kind: "turn-off" })}>
                Turn off
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {current.kind === "new-codes" ? (
          <ProofStep
            title="Get new backup codes"
            body="Your old backup codes stop working."
            submit="Get new codes"
            busy="Creating…"
            path="/two-factor/generate-backup-codes"
            onPending={setPending}
            onDone={(d) => showCodes(d.backupCodes ?? [], false)}
          />
        ) : null}
        {current.kind === "turn-off" ? (
          <ProofStep
            title="Turn off authenticator?"
            body="Anyone with your password will be able to sign in. Your backup codes and trusted devices are removed."
            submit="Turn off authenticator"
            busy="Turning off…"
            path="/two-factor/disable"
            destructive
            onPending={setPending}
            onDone={() => {
              close();
              toast("Authenticator turned off.");
              router.refresh();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

type StepResult = { totpURI?: string; backupCodes?: string[] };

function ProofStep({
  title,
  body,
  submit,
  busy,
  path,
  destructive,
  onPending,
  onDone,
}: {
  title: string;
  body: string;
  submit: string;
  busy: string;
  path: string;
  destructive?: boolean;
  onPending: (pending: boolean) => void;
  onDone: (data: StepResult) => void;
}) {
  const id = React.useId();
  const proof = useProof({ both: true });
  const { message, retry, run, pending } = useDialogRequest(onPending);
  const first = proof.needsPassword ? proof.refs.password : proof.refs.code;
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus once, when the step appears
  React.useEffect(() => first.current?.focus(), []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || retry.active) return;
    const missing = proof.missing();
    if (missing.password || missing.code) return proof.reject(missing);
    await run<StepResult>(path, proof.body(), onDone, (err) => proof.failed(err.code));
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{body}</DialogDescription>
      </DialogHeader>
      <form id={id} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <ProofFields proof={proof} disabled={pending} />
        <StepMessage retry={retry}>{message}</StepMessage>
      </form>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary" size="form" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button
          type="submit"
          form={id}
          variant={destructive ? "destructive" : "primary"}
          size="form"
          disabled={pending || retry.active}
          aria-busy={pending}
        >
          <PendingLabel pending={pending} idle={submit} busy={busy} />
        </Button>
      </DialogFooter>
    </>
  );
}

function ScanStep({
  uri,
  onPending,
  onDone,
  onRestart,
}: {
  uri: string;
  onPending: (pending: boolean) => void;
  onDone: () => void;
  onRestart: () => void;
}) {
  const id = React.useId();
  const ref = React.useRef<HTMLInputElement>(null);
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const { message, retry, run, pending } = useDialogRequest(onPending);
  const key = new URL(uri).searchParams.get("secret") ?? "";
  const { copied, copy } = useCopied();
  React.useEffect(() => ref.current?.focus(), []);

  function reject(text: string) {
    setError(text);
    ref.current?.focus();
    ref.current?.select();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || retry.active) return;
    const digits = code.replace(/\D/g, "");
    if (digits.length !== 6) return reject("Enter the 6-digit code from your app.");
    await run("/two-factor/verify-totp", { code: digits }, onDone, (err) => {
      if (err.code !== "INVALID_CODE") return false;
      reject("Code is incorrect. Try the one your app shows now.");
      return true;
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Scan with your app</DialogTitle>
        <DialogDescription>Then enter the code it shows. Nothing changes until you do.</DialogDescription>
      </DialogHeader>
      <form id={id} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <QrCode uri={uri} />
        <div className="flex flex-col gap-1">
          <p className="type-caption text-foreground-3">Can&apos;t scan? Enter this key in your app.</p>
          <div className="flex items-center gap-2 bg-surface py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 type-mono-sm select-all [overflow-wrap:anywhere]">{key}</code>
            <Button
              variant="ghost"
              size="icon"
              aria-label={copied ? "Copied setup key" : "Copy setup key"}
              onClick={() => copy(key)}
            >
              {copied ? <CheckIcon className="q-check" /> : <CopyIcon />}
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-code`}>6-digit code</Label>
          <Input
            ref={ref}
            id={`${id}-code`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            placeholder="123456"
            className="tabular-nums"
            value={code}
            readOnly={pending}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => {
              setCode(e.target.value);
              setError(null);
            }}
          />
          <FieldError id={`${id}-error`}>{error}</FieldError>
        </div>
        <StepMessage retry={retry}>{message}</StepMessage>
      </form>
      <DialogFooter>
        <Button variant="secondary" size="form" disabled={pending} onClick={onRestart}>
          Back
        </Button>
        <Button
          type="submit"
          form={id}
          variant="primary"
          size="form"
          disabled={pending || retry.active}
          aria-busy={pending}
        >
          <PendingLabel pending={pending} idle="Turn on" busy="Turning on…" />
        </Button>
      </DialogFooter>
    </>
  );
}

function CodesStep({
  codes,
  fresh,
  warned,
  onSaved,
  onDone,
}: {
  codes: string[];
  fresh: boolean;
  warned: boolean;
  onSaved: () => void;
  onDone: () => void;
}) {
  const copyRef = React.useRef<HTMLButtonElement>(null);
  const { copied, copy } = useCopied();
  React.useEffect(() => copyRef.current?.focus(), []);

  function download() {
    const text = `hush backup codes\nEach code works once.\n\n${codes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "hush-backup-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
    onSaved();
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {fresh ? "Authenticator is on. Save your backup codes" : "Save your new backup codes"}
        </DialogTitle>
        <DialogDescription>
          If you lose your phone, these are your way in. Each works once, and you can&apos;t see them again.
          {fresh ? " Other devices were signed out." : ""}
        </DialogDescription>
      </DialogHeader>
      <ul
        aria-label="Backup codes"
        className="grid grid-cols-2 gap-x-6 gap-y-2 bg-revealed p-4 max-[340px]:grid-cols-1"
      >
        {codes.map((c) => (
          <li key={c}>
            <code className="type-mono select-all">{c}</code>
          </li>
        ))}
      </ul>
      <p role="alert" className="type-body text-destructive-text empty:hidden">
        {warned ? "You haven't copied or downloaded these codes. They disappear when you close this." : null}
      </p>
      <div className="flex flex-wrap gap-4">
        <Button
          ref={copyRef}
          variant="primary"
          size="form"
          onClick={async () => {
            if (await copy(codes.join("\n"))) onSaved();
          }}
        >
          {copied ? <CheckIcon className="q-check" /> : <CopyIcon />}
          <span aria-live="polite">{copied ? "Copied" : "Copy codes"}</span>
        </Button>
        <Button size="form" onClick={download}>
          <DownloadIcon />
          Download
        </Button>
        <Button variant="ghost" size="form" className="ml-auto" onClick={onDone}>
          {warned ? "Close" : "Done"}
        </Button>
      </div>
    </>
  );
}

function StepMessage({ retry, children }: { retry: ReturnType<typeof useRetryAfter>; children: React.ReactNode }) {
  return (
    <p role="alert" className="type-body text-destructive-text text-pretty empty:hidden">
      {retry.active ? <RetryAfterMessage remaining={retry.remaining} announced={retry.announced} /> : children}
    </p>
  );
}

function useDialogRequest(onPending: (pending: boolean) => void) {
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const retry = useRetryAfter();
  async function run<T>(
    path: string,
    body: Record<string, unknown>,
    onOk: (data: T) => void,
    onFieldError: (e: AuthFailure) => boolean,
  ) {
    const busy = (v: boolean) => {
      setPending(v);
      onPending(v);
    };
    busy(true);
    setMessage(null);
    const res = await postAuth<T>(path, body);
    busy(false);
    if (res.ok) return onOk(res.data);
    if (res.error.status === 401 && res.error.code !== "INVALID_CODE") return window.location.assign("/login");
    if (res.error.code === "rate_limited") retry.start(res.error.retryAfterSeconds ?? 60);
    else if (res.error.code === "api_unreachable") setMessage(UNREACHABLE);
    else if (!onFieldError(res.error)) setMessage("That didn't work. Nothing was changed. Try again.");
  }
  return { pending, message, retry, run };
}
