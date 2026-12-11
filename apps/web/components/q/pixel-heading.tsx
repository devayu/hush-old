import type * as React from "react";
import { cn } from "@/lib/utils";

const SIZE = { 22: "type-pixel-22", 33: "type-pixel-33", 44: "type-pixel-44" } as const;

type Props = {
  /** Departure Mono renders crisp only at 22, 33 and 44px. */
  size: 22 | 33 | 44;
  as?: "h1" | "h2" | "h3" | "p" | "span" | "div";
} & React.HTMLAttributes<HTMLElement>;

/** Display text only: one line, truncated, fixed line-height (no layout shift on font swap). */
export function PixelHeading({ size, as: Tag = "h2", className, ...props }: Props) {
  return <Tag className={cn(SIZE[size], "min-w-0 text-foreground", className)} {...props} />;
}
