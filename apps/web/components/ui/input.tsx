import type * as React from "react";
import { cn } from "@/lib/utils";

/** Surface fill, 1px frame, focus = the global ring. 16px on mobile to stop iOS zoom. */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 border border-frame bg-surface px-3 text-base text-foreground placeholder:text-foreground-3 sm:text-sm max-sm:h-11",
        "read-only:bg-hover disabled:cursor-not-allowed disabled:opacity-40",
        "aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
