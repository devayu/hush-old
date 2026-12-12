"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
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

const COPIED_MS = 1500;

/**
 * The one place accent dither appears: a 4px 50% accent frame around a solid
 * revealed plate; the frame steps in 12% -> 25% -> 50% on mount. The token lives only in component state; never in a title,
 * URL or log. Closing before copying asks first.
 */
export function TokenRevealOnce({ token, name, onClose }: { token: string; name: string; onClose: () => void }) {
  const [copied, setCopied] = React.useState(false);
  const [copiedSnippet, setCopiedSnippet] = React.useState(false);
  const [everCopied, setEverCopied] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [announce, setAnnounce] = React.useState("");
  const copyRef = React.useRef<HTMLButtonElement>(null);
  const tokenRef = React.useRef<HTMLElement>(null);
  const snippetRef = React.useRef<HTMLElement>(null);
  const closingRef = React.useRef(false);

  // Kept strictly in component state; never persisted to URL, title, or console.
  const cliSnippet = `HUSH_TOKEN=${token} hush run -- bun dev`;

  React.useEffect(() => {
    copyRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);

  React.useEffect(() => {
    if (!copiedSnippet) return;
    const t = setTimeout(() => setCopiedSnippet(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copiedSnippet]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setEverCopied(true);
      setAnnounce("");
      requestAnimationFrame(() => setAnnounce("Token copied"));
    } catch {
      toast("Couldn't copy. Select the token and copy it manually.");
      const el = tokenRef.current;
      const sel = window.getSelection();
      if (el && sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(cliSnippet);
      setCopiedSnippet(true);
      setEverCopied(true);
      setAnnounce("");
      requestAnimationFrame(() => setAnnounce("CLI snippet copied"));
    } catch {
      toast("Couldn't copy. Select the command and copy it manually.");
      const el = snippetRef.current;
      const sel = window.getSelection();
      if (el && sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }

  return (
    <section aria-label={`New token ${name}`} className="dither-frame q-panel-in mb-6">
      <div className="flex flex-col items-start gap-4 bg-revealed p-5 max-sm:p-4">
        <div className="flex w-full flex-wrap items-baseline justify-between gap-2 border-b border-warning/25 pb-3">
          <span className="type-pixel-11 text-accent-text">Token created · shown once</span>
          <span className="type-mono-sm text-foreground-2">{name}</span>
        </div>

        <div className="w-full border-l-2 border-l-warning bg-surface px-3.5 py-3">
          <code
            ref={tokenRef}
            className="block w-full select-all type-mono-lg text-foreground [overflow-wrap:anywhere]"
            data-1p-ignore
          >
            {token}
          </code>
        </div>

        <p className="type-body text-warning-text">Copy this token now. You won&apos;t see it again.</p>

        <div className="flex flex-wrap items-center gap-3">
          <Button ref={copyRef} variant="primary" onClick={() => void copy()}>
            {copied ? (
              <CheckIcon strokeWidth={1.5} aria-hidden="true" className="q-check" />
            ) : (
              <CopyIcon strokeWidth={1.5} aria-hidden="true" />
            )}
            <span className="inline-grid">
              <span className={copied ? "invisible col-start-1 row-start-1" : "col-start-1 row-start-1"}>
                Copy token
              </span>
              <span className={copied ? "col-start-1 row-start-1" : "invisible col-start-1 row-start-1"}>Copied</span>
            </span>
          </Button>
          <Button variant="secondary" onClick={() => (everCopied ? onClose() : setConfirmOpen(true))}>
            Close
          </Button>
        </div>

        <div className="flex w-full flex-col gap-2 border-t border-warning/25 pt-4">
          <span className="type-pixel-11 text-foreground-3">CLI quick start</span>
          <div className="flex items-center justify-between gap-2 bg-surface px-3 py-2">
            <code
              ref={snippetRef}
              className="min-w-0 flex-1 select-all type-mono-sm text-foreground-2 [overflow-wrap:anywhere]"
              data-1p-ignore
            >
              {cliSnippet}
            </code>
            <Button variant="ghost" size="icon" aria-label="Copy CLI command" onClick={() => void copySnippet()}>
              {copiedSnippet ? (
                <CheckIcon strokeWidth={1.5} aria-hidden="true" className="q-check text-accent-text" />
              ) : (
                <CopyIcon strokeWidth={1.5} aria-hidden="true" />
              )}
            </Button>
          </div>
          <p className="type-caption text-foreground-3">
            Or run <code className="type-mono-sm text-foreground-2">hush login</code> to store a session locally.
          </p>
        </div>

        <span className="sr-only" aria-live="polite">
          {announce}
        </span>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // Unmount this panel only after the dialog has fully closed.
            if (closingRef.current) {
              e.preventDefault();
              onClose();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Close without copying the token?</AlertDialogTitle>
            <AlertDialogDescription>
              It can&apos;t be shown again. You can revoke it and create a new one.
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
    </section>
  );
}
