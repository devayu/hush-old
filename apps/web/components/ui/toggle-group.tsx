"use client";

import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import * as React from "react";
import { useSlidingIndicator } from "@/components/q/use-sliding-indicator";
import { cn } from "@/lib/utils";

/** Sharp architectural segmented control with a smoothly gliding active plate. */
function ToggleGroup({ className, value, children, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const dep = Array.isArray(value) ? value.join(",") : (value ?? "");
  useSlidingIndicator(`toggle-group:${id}`, rootRef, '[data-state="on"]', dep);

  return (
    <ToggleGroupPrimitive.Root
      ref={rootRef}
      data-slot="toggle-group"
      value={value as never}
      className={cn(
        "relative inline-flex h-9 w-fit max-w-full items-stretch gap-0.5 overflow-x-auto border border-frame bg-plate p-0.5 max-sm:h-11",
        className,
      )}
      {...props}
    >
      <span aria-hidden="true" className="q-glide-indicator" />
      {children}
    </ToggleGroupPrimitive.Root>
  );
}

function ToggleGroupItem({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(
        "q-tab relative z-10 inline-flex items-center justify-center gap-2 whitespace-nowrap px-3 type-body-strong text-foreground-3 transition-colors duration-150",
        "hover:text-foreground focus-visible:outline-offset-[-2px]",
        "data-[state=on]:text-accent-text",
        "disabled:cursor-not-allowed disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
