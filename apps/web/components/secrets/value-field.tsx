import type * as React from "react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** Mono secret-value textarea: no autocomplete, spellcheck or password-manager capture. */
export function ValueField({
  className,
  grow,
  ...props
}: React.ComponentProps<"textarea"> & {
  /** Start at 1 row and grow with the content up to 6 rows. */
  grow?: boolean;
}) {
  return (
    <Textarea
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="none"
      spellCheck={false}
      data-1p-ignore
      data-lpignore="true"
      className={cn(
        "font-mono sm:text-[13px] sm:leading-5 [overflow-wrap:anywhere]",
        grow && "field-sizing-content max-h-[136px] min-h-9 resize-none",
        className,
      )}
      {...props}
    />
  );
}
