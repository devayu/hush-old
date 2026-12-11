import { cn } from "@/lib/utils";

/** 32px `.dither-ramp` band, full width. Decorative; never holds text. Only on EmptyState and the /login bottom edge. */
export function DitherBand({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("dither-ramp h-8 w-full", className)} />;
}
