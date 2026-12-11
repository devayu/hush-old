import type * as React from "react";
import { cn } from "@/lib/utils";

const SIZE = { 22: "type-pixel-22", 33: "type-pixel-33" } as const;

type Props = {
  /** Departure Mono renders crisp at multiples of 11px; the app uses 22 and 33. */
  size: 22 | 33;
  as?: "h1" | "h2" | "h3" | "p" | "span" | "div";
} & React.HTMLAttributes<HTMLElement>;

/** Display text only: one line, truncated, fixed line-height (no layout shift on font swap). */
export function PixelHeading({ size, as: Tag = "h2", className, ...props }: Props) {
  return <Tag className={cn(SIZE[size], "min-w-0 text-foreground", className)} {...props} />;
}
