import type * as React from "react";
import { cn } from "@/lib/utils";
import { ViewfinderFrame } from "./viewfinder-frame";

/**
 * A framed surface for data: an optional `PaneBar`, one `PaneScroll`, an optional `PaneFoot`. In a
 * `Page fit` it takes the space that is left and only `PaneScroll` moves, so the bars stay in view.
 */
export function Pane({ className, ...props }: React.ComponentProps<typeof ViewfinderFrame>) {
  return <ViewfinderFrame className={cn("pane min-w-0", className)} {...props} />;
}

/** The controls that act on the data below. */
export function PaneBar({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex min-h-bar shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-pane py-1.5",
        className,
      )}
      {...props}
    />
  );
}

/** The part that scrolls. Sticky rows inside need an opaque background. */
export function PaneScroll({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("pane-scroll reading-plate", className)} {...props} />;
}

/** Counts, paging and shortcut hints. */
export function PaneFoot({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex min-h-row shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-line border-t bg-chrome px-pane py-1.5 type-caption text-foreground-3",
        className,
      )}
      {...props}
    />
  );
}
