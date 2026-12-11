"use client";

import { ChevronsUpDownIcon, LogOutIcon, UserIcon } from "lucide-react";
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
import { cn } from "@/lib/utils";

type User = { name: string; email: string } | null;

/** Account menu: theme (Dark / Light / System) and sign out. */
export function UserMenu({ user, compact = false }: { user: User; compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const [signingOut, setSigningOut] = React.useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await authClient.signOut();
    } finally {
      // Full navigation so every server component re-renders without the session.
      window.location.assign("/login");
    }
  }

  const label = user ? `${user.name}, ${user.email}` : "Account";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {compact ? (
          <Button variant="ghost" size="icon" aria-label={`Account menu: ${label}`}>
            <UserIcon strokeWidth={1.5} />
          </Button>
        ) : (
          <Button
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
      <DropdownMenuContent side="top" align="start" className={cn("w-56")}>
        {user ? (
          <DropdownMenuLabel className="flex flex-col">
            <span className="truncate type-body-strong text-foreground">{user.name}</span>
            <span className="truncate">{user.email}</span>
          </DropdownMenuLabel>
        ) : null}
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
  );
}
