import type * as React from "react";
import { cn } from "@/lib/utils";

/** Same skin as Input: surface fill, 1px frame, global focus ring, 16px on mobile to stop iOS zoom. */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "block w-full min-w-0 resize-y border border-frame bg-surface px-3 py-2 text-base text-foreground placeholder:text-foreground-3 sm:text-sm",
        "read-only:bg-hover disabled:cursor-not-allowed disabled:opacity-40",
        "aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
