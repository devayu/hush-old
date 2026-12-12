import type * as React from "react";
import { cn } from "@/lib/utils";

/** Grounded 4px reading well matching Input. 16px on mobile to stop iOS zoom. */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "block w-full min-w-0 resize-y rounded-none border border-frame bg-plate px-3 py-2 text-base text-foreground transition-[border-color,background-color] duration-150 placeholder:text-foreground-3 hover:border-frame-strong focus:border-frame-strong sm:text-sm",
        "read-only:bg-hover disabled:cursor-not-allowed disabled:opacity-40",
        "aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
