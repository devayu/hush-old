"use client";

import { ChevronsUpDownIcon, LockKeyholeIcon, LogOutIcon, UserIcon } from "lucide-react";
import { useTheme } from "next-themes";
import * as React from "react";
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
import { ChangePasswordDialog } from "./change-password-dialog";

type User = { name: string; email: string } | null;

/** Account menu: identity, change password, theme (Dark / Light / System) and sign out. */
export function UserMenu({ user, compact = false }: { user: User; compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const [signingOut, setSigningOut] = React.useState(false);
  const [passwordOpen, setPasswordOpen] = React.useState(false);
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

  const label = user ? `${user.name}, ${user.email}` : "Account unavailable";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {compact ? (
            <Button ref={triggerRef} variant="ghost" size="icon" aria-label={`Account menu: ${label}`}>
              <UserIcon strokeWidth={1.5} />
            </Button>
          ) : (
            <Button
              ref={triggerRef}
              variant="ghost"
              className="h-auto min-h-11 w-full justify-between px-2 py-1.5 text-left"
              aria-label={`Account menu: ${label}`}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate type-body-strong">{user?.name ?? "Account"}</span>
                <span className="truncate type-caption text-foreground-3">{user?.email ?? "Unavailable"}</span>
              </span>
              <ChevronsUpDownIcon strokeWidth={1.5} className="text-foreground-3" />
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={compact ? "right" : "top"}
          align={compact ? "end" : "start"}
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
            <DropdownMenuItem
              onSelect={() => {
                openingDialog.current = true;
                setPasswordOpen(true);
              }}
            >
              <LockKeyholeIcon strokeWidth={1.5} />
              Change password
            </DropdownMenuItem>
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
          <DropdownMenuRadioGroup value={theme ?? "dark"} onValueChange={setTheme}>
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
        <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} returnFocusTo={triggerRef} />
      ) : null}
    </>
  );
}
