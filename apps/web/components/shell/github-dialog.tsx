"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { disconnectGithubAction } from "@/app/(app)/[org]/actions";
import { GithubMark } from "@/components/q/github-mark";
import { PendingLabel } from "@/components/q/pending-label";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { useActionFailure } from "@/components/q/write-guard";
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
import { githubErrorMessage, postAuth } from "@/lib/auth-request";
import { ProofFields, useAccount, useProof } from "./account";

/** Reports how the trip to GitHub ended, once, and cleans the URL. */
export function useGithubReturn() {
  React.useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("github");
    if (!outcome) return;
    const error = url.searchParams.get("error");
    for (const k of ["github", "error", "error_description"]) url.searchParams.delete(k);
    window.history.replaceState(null, "", url.pathname + url.search);
    toast(outcome === "connected" ? "GitHub connected." : githubErrorMessage(error ?? ""));
  }, []);
}

export function GithubDialog({
  open,
  onOpenChange,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: React.RefObject<HTMLElement | null>;
}) {
  const security = useAccount()?.security;
  const connected = security?.github ?? false;
  const onlyWayIn = connected && !security?.password;
  const id = React.useId();
  const router = useRouter();
  const proof = useProof();
  const retry = useRetryAfter();
  const fail = useActionFailure();
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  async function connect() {
    const here = window.location.pathname;
    const res = await postAuth<{ url?: string }>("/link-social", {
      ...proof.body(),
      provider: "github",
      callbackURL: `${here}?github=connected`,
      errorCallbackURL: `${here}?github=failed`,
      disableRedirect: true,
    });
    if (res.ok && res.data.url) return window.location.assign(res.data.url);
    setPending(false);
    if (res.ok) return setMessage(githubErrorMessage(""));
    if (res.error.code === "rate_limited") retry.start(res.error.retryAfterSeconds ?? 60);
    else if (res.error.code === "api_unreachable") fail("network");
    else if (res.error.status === 401) window.location.assign("/login");
    else if (!proof.failed(res.error.code)) setMessage("That didn't work. Nothing was changed. Try again.");
  }

  async function disconnect() {
    const res = await disconnectGithubAction(proof.body()).catch(() => null);
    setPending(false);
    if (!res) return fail("network");
    if (res.ok) {
      onOpenChange(false);
      toast("GitHub disconnected.");
      router.refresh();
    } else if (res.error.status === 429) retry.start(res.error.retryAfterSeconds ?? 60);
    else if (!fail(res.error) && !proof.failed(res.error.code)) setMessage(res.error.message);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || retry.active) return;
    const missing = proof.missing();
    if (missing.password || missing.code) return proof.reject(missing);
    setPending(true);
    setMessage(null);
    await (connected ? disconnect() : connect());
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!pending) onOpenChange(v);
      }}
    >
      <DialogContent
        className="gap-6 p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocusTo.current?.focus();
          proof.reset();
          setMessage(null);
        }}
      >
        <DialogHeader>
          <DialogTitle>{connected ? "Disconnect GitHub?" : "Connect GitHub"}</DialogTitle>
          <DialogDescription>
            {onlyWayIn
              ? "GitHub is your only way to sign in. Set a password before you disconnect it."
              : connected
                ? "You'll sign in with your email and password."
                : "You can then sign in with GitHub. If you use an authenticator, sign-in still asks for its code."}
          </DialogDescription>
        </DialogHeader>
        {onlyWayIn ? null : (
          <form id={id} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <ProofFields proof={proof} disabled={pending} />
            <p role="alert" className="type-body text-destructive-text empty:hidden">
              {retry.active ? <RetryAfterMessage remaining={retry.remaining} announced={retry.announced} /> : message}
            </p>
          </form>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary" size="form" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          {onlyWayIn ? (
            <Button variant="primary" size="form" onClick={() => window.location.assign("/login/reset")}>
              Set a password
            </Button>
          ) : (
            <Button
              type="submit"
              form={id}
              variant={connected ? "destructive" : "primary"}
              size="form"
              disabled={pending || retry.active}
              aria-busy={pending}
            >
              {connected ? (
                <PendingLabel pending={pending} idle="Disconnect GitHub" busy="Disconnecting…" />
              ) : (
                <PendingLabel
                  pending={pending}
                  idle={
                    <>
                      <GithubMark />
                      Connect GitHub
                    </>
                  }
                  busy="Opening GitHub…"
                />
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
