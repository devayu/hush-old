"use client";

import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Segmented control: one 1px frame, items share edges; the selected item is an inverted accent-subtle plate. */
function ToggleGroup({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={cn("inline-flex h-9 w-fit items-stretch border border-frame bg-surface max-sm:h-11", className)}
      {...props}
    />
  );
}

function ToggleGroupItem({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap border-frame px-3 type-body-strong text-foreground-2 not-first:border-l",
        "hover:bg-hover hover:text-foreground focus-visible:outline-offset-[-2px]",
        "data-[state=on]:bg-accent-subtle data-[state=on]:text-accent-text",
        "disabled:cursor-not-allowed disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
