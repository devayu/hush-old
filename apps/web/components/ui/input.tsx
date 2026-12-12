import type * as React from "react";
import { cn } from "@/lib/utils";

/** Grounded 4px reading well, 1px frame, global focus ring. 16px on mobile to stop iOS zoom. */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-none border border-frame bg-plate px-3 text-base text-foreground transition-[border-color,background-color] duration-150 placeholder:text-foreground-3 hover:border-frame-strong focus:border-frame-strong sm:text-sm max-sm:h-11",
        "read-only:bg-hover disabled:cursor-not-allowed disabled:opacity-40",
        "aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
