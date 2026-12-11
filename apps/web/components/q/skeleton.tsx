import { cn } from "@/lib/utils";

/** Static `.dither-25` block. Never shimmers. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("dither-25 h-4", className)} />;
}
