"use client";

import { FingerprintIcon, LockKeyholeIcon, LogOutIcon, ShieldCheckIcon, Trash2Icon, UserIcon } from "lucide-react";
import * as React from "react";
import { GithubMark } from "@/components/q/github-mark";
import { useThemeReveal } from "@/components/q/use-theme-reveal";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth-client";
import { useAccount } from "./account";
import { AuthenticatorDialog } from "./authenticator-dialog";
import { ChangePasswordDialog } from "./change-password-dialog";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { GithubDialog, useGithubReturn } from "./github-dialog";
import { PasskeysDialog } from "./passkeys-dialog";

type OpenDialog = "password" | "passkeys" | "authenticator" | "github" | "delete" | null;

/** Account menu: identity, password, passkeys, authenticator, GitHub, deletion, theme (Dark / Light / System) and sign out. */
export function UserMenu() {
  const user = useAccount();
  useGithubReturn();
  const { theme, changeTheme } = useThemeReveal();
  const [signingOut, setSigningOut] = React.useState(false);
  const [dialog, setDialog] = React.useState<OpenDialog>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const openingDialog = React.useRef(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await authClient.signOut();
    } finally {
      // Full navigation so every server component re-renders without the session.
      window.location.assign("/login");
    }
  }

  function show(next: OpenDialog) {
    openingDialog.current = true;
    setDialog(next);
  }
  const dialogProps = (name: OpenDialog) => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
    returnFocusTo: triggerRef,
  });

  const label = user ? `${user.name}, ${user.email}` : "Account unavailable";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={triggerRef} variant="ghost" size="icon" aria-label={`Account menu: ${label}`}>
            <UserIcon strokeWidth={1.5} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="bottom"
          align="end"
          className="w-60"
          onCloseAutoFocus={(e) => {
            // The dialog takes focus; it hands it back to the trigger when it closes.
            if (openingDialog.current) {
              e.preventDefault();
              openingDialog.current = false;
            }
          }}
        >
          {user ? (
            <DropdownMenuLabel className="flex flex-col" title={user.email}>
              <span className="truncate type-body-strong text-foreground">{user.name}</span>
              <span className="truncate type-caption text-foreground-3">{user.email}</span>
            </DropdownMenuLabel>
          ) : (
            <DropdownMenuLabel className="type-body-strong text-foreground">Account unavailable</DropdownMenuLabel>
          )}
          <DropdownMenuSeparator />
          {user ? (
            <>
              {user.security.password ? (
                <DropdownMenuItem onSelect={() => show("password")}>
                  <LockKeyholeIcon strokeWidth={1.5} />
                  Change password
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => window.location.assign("/login/reset")}>
                  <LockKeyholeIcon strokeWidth={1.5} />
                  Set a password
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => show("passkeys")}>
                <FingerprintIcon strokeWidth={1.5} />
                {user.security.passkey ? "Passkeys" : "Add a passkey"}
                {user.security.passkey ? <span className="ml-auto type-caption text-foreground-3">On</span> : null}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => show("authenticator")}>
                <ShieldCheckIcon strokeWidth={1.5} />
                {user.security.twoFactor ? "Authenticator" : "Set up authenticator"}
                {user.security.twoFactor ? <span className="ml-auto type-caption text-foreground-3">On</span> : null}
              </DropdownMenuItem>
              {user.githubEnabled || user.security.github ? (
                <DropdownMenuItem onSelect={() => show("github")}>
                  <GithubMark />
                  {user.security.github ? "GitHub" : "Connect GitHub"}
                  {user.security.github ? (
                    <span className="ml-auto type-caption text-foreground-3">Connected</span>
                  ) : null}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem variant="destructive" onSelect={() => show("delete")}>
                <Trash2Icon strokeWidth={1.5} />
                Delete account
              </DropdownMenuItem>
            </>
          ) : (
            <DropdownMenuItem disabled className="h-auto flex-col items-start gap-0 py-1.5">
              <span className="flex items-center gap-2">
                <LockKeyholeIcon strokeWidth={1.5} />
                Change password
              </span>
              <span className="pl-6 type-caption text-foreground-3">Unavailable while the API is down</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={theme ?? "light"}
            onValueChange={(value) => changeTheme(value, triggerRef.current)}
          >
            <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={signingOut}
            onSelect={(e) => {
              e.preventDefault();
              void signOut();
            }}
          >
            <LogOutIcon strokeWidth={1.5} />
            {signingOut ? "Signing out…" : "Sign out"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {user ? (
        <>
          <ChangePasswordDialog {...dialogProps("password")} />
          <PasskeysDialog {...dialogProps("passkeys")} />
          <AuthenticatorDialog {...dialogProps("authenticator")} />
          <GithubDialog {...dialogProps("github")} />
          <DeleteAccountDialog {...dialogProps("delete")} />
        </>
      ) : null}
    </>
  );
}
