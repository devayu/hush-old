"use client";

import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type ActionError, isUnreachable } from "@/lib/action-result";
import { useHealth } from "./health-provider";

export const UNAVAILABLE_TOOLTIP = "Unavailable while the API is down";
export const UNREACHABLE_TOAST = "Couldn't reach the hush API. Nothing was changed.";
const LOCKED_TOAST = "Secrets are locked. The API can't decrypt secrets, so nothing was changed.";

/** Writes are blocked while health reads down or degraded (locked). Unknown = allowed. */
export function useWritesBlocked(): boolean {
  const { status } = useHealth();
  return status === "down" || status === "degraded";
}

/**
 * A write button that stays focusable but aria-disabled with a tooltip while the
 * API is down. Rendered data stays; only writes are held back.
 */
export function GuardedButton({ onClick, children, ...props }: ButtonProps) {
  const blocked = useWritesBlocked();
  if (!blocked) {
    return (
      <Button onClick={onClick} {...props}>
        {children}
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button {...props} aria-disabled="true" onClick={(e) => e.preventDefault()}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{UNAVAILABLE_TOOLTIP}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Shared handling for failed actions. Returns true when it handled the error
 * (toast + health recheck, or redirect to /login); false for field-level errors.
 */
export function useActionFailure(): (e: ActionError | "network") => boolean {
  const { recheck } = useHealth();
  return (e) => {
    if (e === "network" || isUnreachable(e)) {
      toast(UNREACHABLE_TOAST);
      void recheck();
      return true;
    }
    if (e.code === "kek_unavailable") {
      toast(LOCKED_TOAST);
      void recheck();
      return true;
    }
    if (e.status === 401) {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return true;
    }
    return false;
  };
}
