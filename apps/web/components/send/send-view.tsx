"use client";

import { type KeyRequestOpened, keyRequestContext, sealValue } from "@hush/shared";
import * as React from "react";
import { openRequestAction, reportRequestAction, sendKeysAction } from "@/app/send/actions";
import { EmptyState } from "@/components/q/empty-state";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { PixelHeading } from "@/components/q/pixel-heading";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { Skeleton } from "@/components/q/skeleton";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { ValueField } from "@/components/secrets/value-field";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/format";
import { plural, validateValue } from "@/lib/secrets";

type State =
  | { s: "loading" }
  | { s: "incomplete" | "gone" | "unreachable" | "reported" }
  | { s: "ready"; secret: string; link: KeyRequestOpened }
  | { s: "sent"; from: string; count: number };

const subscribeHash = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};
/** Null while the server renders: the part after the # never leaves the browser with the address. */
const useHash = () =>
  React.useSyncExternalStore<string | null>(
    subscribeHash,
    () => window.location.hash.slice(1),
    () => null,
  );

/** The page behind a link that asks for keys. */
export function SendView({ contact }: { contact: string }) {
  const secret = useHash();
  const [state, setState] = React.useState<State>({ s: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  const doneRef = React.useRef<HTMLDivElement>(null);
  const answered = state.s === "sent" || state.s === "reported";

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks again after a failure.
  React.useEffect(() => {
    if (secret === null) return;
    if (!/^[\w-]{32}$/.test(secret)) return setState({ s: "incomplete" });
    let live = true;
    setState({ s: "loading" });
    void read(secret).then((next) => live && setState(next));
    return () => {
      live = false;
    };
  }, [secret, attempt]);

  // The button that had the focus is gone by now.
  React.useEffect(() => {
    if (answered) doneRef.current?.focus();
  }, [answered]);

  if (state.s === "loading") {
    return (
      <div role="status" aria-label="Opening the link" className="q-delayed flex flex-col gap-4 p-4 sm:p-8">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="w-full" />
        <Skeleton className="w-2/3" />
      </div>
    );
  }
  if (state.s === "ready") {
    return <SendForm key={state.link.id} secret={state.secret} link={state.link} onState={setState} />;
  }
  const { title, body } = outcome(state, contact);
  return (
    <div ref={doneRef} role="status" tabIndex={-1} className="outline-none">
      <EmptyState
        icon="key"
        title={title}
        body={body}
        action={
          state.s === "unreachable" ? <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button> : undefined
        }
      />
    </div>
  );
}

async function read(secret: string): Promise<State> {
  const r = await openRequestAction(secret).catch(() => null);
  if (r?.ok) return { s: "ready", secret, link: r.data };
  return { s: r?.error.status === 404 ? "gone" : "unreachable" };
}

function outcome(
  state: Exclude<State, { s: "loading" | "ready" }>,
  contact: string,
): { title: string; body: React.ReactNode } {
  switch (state.s) {
    case "sent":
      return {
        title: state.count === 1 ? "Key sent" : "Keys sent",
        body: `${state.from} can use ${state.count === 1 ? "it" : "them"} now. The link no longer works, and you can close this page.`,
      };
    case "gone":
      return {
        title: "This link doesn't work any more",
        body: "It was used or cancelled, or it is older than 7 days. Ask the person who sent it for a new one.",
      };
    case "incomplete":
      return {
        title: "Part of this link is missing",
        body: "Open the whole link you were sent, with everything after the #.",
      };
    case "reported":
      return {
        title: "Link reported",
        body: (
          <>
            It no longer works. If you gave this person a key before, make a new one where you got it. Tell us more at{" "}
            <a href={`mailto:${contact}`} className="text-accent-text underline underline-offset-4">
              {contact}
            </a>
            .
          </>
        ),
      };
    case "unreachable":
      return { title: "hush doesn't answer", body: "Your link is fine. Wait a minute and try again." };
  }
}

function SendForm({
  secret,
  link,
  onState,
}: {
  secret: string;
  link: KeyRequestOpened;
  onState: (state: State) => void;
}) {
  const ids = React.useId();
  const retry = useRetryAfter();
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const { from, keys } = link;

  const filled = keys.filter((k) => values[k]);
  const problems = new Map(keys.map((k) => [k, validateValue(values[k] ?? "")]));
  const invalid = [...problems.values()].some(Boolean);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || invalid || retry.active) return;
    if (filled.length === 0) return setMessage("Paste at least one key first.");
    setPending(true);
    setMessage(null);
    const body = JSON.stringify({ values: Object.fromEntries(filled.map((k) => [k, values[k]])) });
    const r = await sealValue(body, link.publicKey, keyRequestContext(link.id), "save")
      .then((box) => sendKeysAction(secret, box))
      .catch(() => null);
    setPending(false);
    if (r?.ok) return onState({ s: "sent", from, count: filled.length });
    if (r?.error.status === 404) return onState({ s: "gone" });
    if (r?.error.status === 429) return retry.start(r.error.retryAfterSeconds ?? 60);
    // Someone added one of these keys, or this page is older than the server's key. Read it again, keep what was typed.
    const next = r && (r.error.status === 409 || r.error.status === 400) ? await read(secret) : null;
    if (next && next.s !== "unreachable") onState(next);
    setMessage(
      r?.error.status === 409
        ? "Some of these keys were added in the meantime. Check what is left and send again."
        : r?.error.status === 400
          ? r.error.message
          : "hush doesn't answer. Nothing was sent. Try again in a minute.",
    );
  }

  return (
    <ViewfinderFrame>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6 p-4 sm:p-8">
        <div className="flex flex-col gap-3">
          <PixelHeading size={22} as="h1" className="[overflow-wrap:anywhere] [white-space:normal]">
            {keys.length === 1 ? "You have a key to send" : `You have ${keys.length} keys to send`}
          </PixelHeading>
          <p className="max-w-prose type-body text-pretty text-foreground-2 [overflow-wrap:anywhere]">
            <strong className="font-medium text-foreground">{from}</strong> asks for {keys.length === 1 ? "it" : "them"}
            , for the project <strong className="font-medium text-foreground">{link.project}</strong>, environment{" "}
            <strong className="font-medium text-foreground">{link.env}</strong>. What you paste is locked in your
            browser and goes straight there.
          </p>
          <p className="max-w-prose border-l-2 border-l-warning bg-surface px-3.5 py-2.5 type-body text-pretty text-foreground [overflow-wrap:anywhere]">
            Only go on if you know {from} and expected this. Not sure? Ask them first, by phone or in a chat you already
            have.
          </p>
        </div>

        {keys.map((key) => {
          const id = `${ids}-${key}`;
          const problem = problems.get(key);
          return (
            <div key={key} className="flex flex-col gap-2">
              <Label htmlFor={id} className="type-mono [overflow-wrap:anywhere]">
                {key}
              </Label>
              <ValueField
                id={id}
                grow
                rows={1}
                value={values[key] ?? ""}
                readOnly={pending}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? `${id}-error` : undefined}
                onChange={(e) => {
                  setValues((v) => ({ ...v, [key]: e.target.value }));
                  setMessage(null);
                }}
              />
              <FieldError id={`${id}-error`}>{problem}</FieldError>
            </div>
          );
        })}

        <p role="alert" className="type-body text-pretty text-destructive-text empty:hidden">
          {retry.active ? <RetryAfterMessage remaining={retry.remaining} announced={retry.announced} /> : message}
        </p>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Button
              type="submit"
              variant="primary"
              size="form"
              disabled={pending || invalid || retry.active}
              aria-busy={pending}
            >
              <PendingLabel
                pending={pending}
                idle={filled.length === 0 ? "Send" : `Send ${plural(filled.length, "key", "keys")}`}
                busy="Sending…"
              />
            </Button>
            <Button variant="ghost" size="form" disabled={pending} onClick={() => setReporting(true)}>
              Report this link
            </Button>
          </div>
          <p className="type-caption text-pretty text-foreground-3" suppressHydrationWarning>
            The link works once, until {formatDate(link.expiresAt)}.{" "}
            {keys.length > 1 ? "What you leave empty is not sent. " : ""}You don't need an account.
          </p>
        </div>
      </form>
      {reporting ? <ReportDialog secret={secret} onClose={() => setReporting(false)} onState={onState} /> : null}
    </ViewfinderFrame>
  );
}

function ReportDialog({
  secret,
  onClose,
  onState,
}: {
  secret: string;
  onClose: () => void;
  onState: (state: State) => void;
}) {
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  async function report() {
    setPending(true);
    setFailed(false);
    const r = await reportRequestAction(secret).catch(() => null);
    if (r?.ok) return onState({ s: "reported" });
    if (r?.error.status === 404) return onState({ s: "gone" });
    setPending(false);
    setFailed(true);
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Report this link?</AlertDialogTitle>
          <AlertDialogDescription>
            Do this when you don't know who sent it, or it looks wrong. The link stops working right away, and we look
            into the account behind it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {failed ? (
          <p role="alert" className="type-caption text-destructive-text">
            That didn't work. Try again in a minute.
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Keep the link</AlertDialogCancel>
          <Button
            variant="destructive"
            size="form"
            disabled={pending}
            aria-busy={pending}
            onClick={() => void report()}
          >
            <PendingLabel pending={pending} idle="Report it" busy="Reporting…" />
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
