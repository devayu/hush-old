"use client";

import type { TokenCreateResponse } from "@hush/shared";
import { CheckIcon, CopyIcon, EyeIcon, EyeOffIcon, XIcon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { Command } from "@/components/q/command";
import { PixelIcon } from "@/components/q/pixel-icon";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { tokenPrefix } from "@/lib/format";
import { cn } from "@/lib/utils";

export function TokenRevealOnce({
  created,
  onClose,
  login,
  inset = false,
}: {
  created: TokenCreateResponse;
  onClose: () => void;
  /** The command that takes the token. Left out where the page already shows it. */
  login?: string;
  /** Already inside a frame, so it draws none of its own. */
  inset?: boolean;
}) {
  const [copied, setCopied] = React.useState(false);
  const [everCopied, setEverCopied] = React.useState(false);
  const [visible, setVisible] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const copyRef = React.useRef<HTMLButtonElement>(null);
  const closingRef = React.useRef(false);

  React.useEffect(() => {
    copyRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(false);
    const timer = window.setTimeout(hide, 30_000);
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", handleEscape);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [visible]);

  React.useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(created.token);
      setEverCopied(true);
      setCopied(true);
      setVisible(false);
    } catch {
      setCopied(false);
      toast("Clipboard unavailable. Reveal the token and copy it manually.");
    }
  }

  function close() {
    setVisible(false);
    if (everCopied) onClose();
    else setConfirmOpen(true);
  }

  const Frame = inset ? "section" : ViewfinderFrame;
  return (
    <Frame
      {...(inset ? null : { as: "section" as const })}
      id="new-token"
      aria-label="New API token"
      className={cn("q-panel-in scroll-mt-6", !inset && "p-5 sm:p-6")}
    >
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center bg-primary text-white">
          <PixelIcon name="key" className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="type-title [overflow-wrap:anywhere]">{created.meta.name} is ready</h2>
          <p className="mt-1 type-body text-foreground-2">Copy the token before closing. You can’t view it again.</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="-mt-2 -mr-2 text-foreground-3"
          aria-label="Close token"
          onClick={close}
        >
          <XIcon />
        </Button>
      </div>
      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2 bg-surface pr-1 pl-3 has-[.bg-revealed]:bg-revealed">
          {visible ? (
            <code
              className="min-w-0 flex-1 select-all bg-revealed py-2 type-mono [overflow-wrap:anywhere]"
              data-1p-ignore
              onCopy={() => {
                if (window.getSelection()?.toString() === created.token) {
                  setEverCopied(true);
                  requestAnimationFrame(() => setVisible(false));
                }
              }}
            >
              {created.token}
            </code>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <code className="hidden type-mono min-[370px]:inline">{tokenPrefix(created.meta).slice(0, -1)}</code>
              <span aria-hidden="true" className="bayer-veil h-3 w-28 shrink-0" />
            </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={visible ? "Hide token" : "Reveal token"}
            aria-pressed={visible}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        </div>
        <Button ref={copyRef} variant="primary" className="h-11 min-w-32" onClick={copy}>
          {copied ? <CheckIcon className="q-check" /> : <CopyIcon />}
          <span aria-live="polite">{copied ? "Copied" : "Copy token"}</span>
        </Button>
      </div>
      {login ? (
        <div className="mt-5 flex max-w-2xl flex-col gap-2">
          <p className="type-body text-foreground-2">Then run this and paste the token at the hidden prompt.</p>
          <Command>{login}</Command>
        </div>
      ) : null}
      {everCopied && !login && (
        <div className="q-enter mt-4 flex items-center justify-between gap-3">
          <p className="type-body text-foreground-2">
            Paste it at the hidden prompt in <code className="type-mono">hush login</code>.
          </p>
          <Button variant="ghost" onClick={close}>
            Done
          </Button>
        </div>
      )}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            if (closingRef.current) {
              e.preventDefault();
              onClose();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Close without copying the token?</AlertDialogTitle>
            <AlertDialogDescription>
              You can’t view it again. You can revoke it and create a new one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus>Go back</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                closingRef.current = true;
              }}
            >
              Close without copying
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Frame>
  );
}
