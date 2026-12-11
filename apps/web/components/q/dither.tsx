import { cn } from "@/lib/utils";

/** 32px `.dither-ramp` band, full width. Decorative; never holds text. */
export function DitherBand({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("dither-ramp h-8 w-full", className)} />;
}

/** 2px `.dither-50` rule under page headers. */
export function DitherRule({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("dither-50 h-0.5 w-full", className)} />;
}
