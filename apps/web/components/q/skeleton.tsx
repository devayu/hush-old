import { cn } from "@/lib/utils";

/**
 * Static `.dither-25` block. Never shimmers. Put `q-delayed` on what holds them, so a fast answer shows none, and
 * always draw the same number at the same widths: they must not say how much is coming.
 */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("dither-25 h-4 opacity-60", className)} />;
}
