"use client";

import * as React from "react";
import { deleteAccountAction } from "@/app/(app)/[org]/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { authClient } from "@/lib/auth-client";
import { ProofForm } from "./proof-dialog";

/** After the account is gone every way out of this dialog leads to the landing page. */
export function DeleteAccountDialog({
  open,
  onOpenChange,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: React.RefObject<HTMLElement | null>;
}) {
  const [pending, setPending] = React.useState(false);
  const [deleted, setDeleted] = React.useState(false);
  const leave = () => window.location.assign("/");

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (pending) return;
        if (deleted) leave();
        else onOpenChange(v);
      }}
    >
      <DialogContent
        className="gap-6 p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        {deleted ? (
          <>
            <DialogHeader>
              <DialogTitle>Your account is deleted</DialogTitle>
              <DialogDescription className="text-pretty">
                Your projects, secrets and API tokens went with it. Encrypted backups that still hold a copy are gone
                after 14 days.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button autoFocus variant="primary" size="form" onClick={leave}>
                Leave hush
              </Button>
            </DialogFooter>
          </>
        ) : (
          <ProofForm
            title="Delete your account?"
            body="Every project and secret in it is deleted, and your API tokens stop working. Save what you need first. This can't be undone."
            submit="Delete account"
            busy="Deleting…"
            destructive
            back="Cancel"
            onPending={setPending}
            onBack={() => onOpenChange(false)}
            run={async (proof) => {
              const res = await deleteAccountAction(proof);
              if (!res.ok) return res.error;
              setDeleted(true);
              // The session is gone already. This only clears its cookie from the browser.
              await authClient.signOut().catch(() => {});
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
