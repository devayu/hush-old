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
  const [everCopied, setEverCopied] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [announce, setAnnounce] = React.useState("");
  const copyRef = React.useRef<HTMLButtonElement>(null);
  const tokenRef = React.useRef<HTMLElement>(null);
  const closingRef = React.useRef(false);

  React.useEffect(() => {
    copyRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);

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

  return (
    <section aria-label={`New token ${name}`} className="dither-frame mb-4">
      <div className="flex flex-col items-start gap-4 bg-revealed p-4">
        <code
          ref={tokenRef}
          className="w-full select-all type-mono-lg text-foreground [overflow-wrap:anywhere]"
          data-1p-ignore
        >
          {token}
        </code>
        <Button ref={copyRef} variant="primary" onClick={() => void copy()}>
          {copied ? (
            <CheckIcon strokeWidth={1.5} aria-hidden="true" className="q-check" />
          ) : (
            <CopyIcon strokeWidth={1.5} aria-hidden="true" />
          )}
          <span className="inline-grid">
            <span className={copied ? "invisible col-start-1 row-start-1" : "col-start-1 row-start-1"}>Copy token</span>
            <span className={copied ? "col-start-1 row-start-1" : "invisible col-start-1 row-start-1"}>Copied</span>
          </span>
        </Button>
        <p className="type-body text-warning-text">Copy this token now. You won&apos;t see it again.</p>
        <Button variant="secondary" onClick={() => (everCopied ? onClose() : setConfirmOpen(true))}>
          Close
        </Button>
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
