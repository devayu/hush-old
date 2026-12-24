import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A dashboard page. With `fit`, a desktop window shows the whole page at once: the header and filters stay
 * put and the `Pane`s inside take the space that is left and scroll on their own.
 */
export function Page({ fit = false, className, ...props }: React.ComponentProps<"div"> & { fit?: boolean }) {
  return <div className={cn("min-w-0", fit && "page-fit", className)} {...props} />;
}
