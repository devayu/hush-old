import type * as React from "react";
import { cn } from "@/lib/utils";

/** The main canvas with the 32px grid lattice (off below 768px and in high-contrast modes). */
export function GridCanvas({ className, ...props }: React.ComponentProps<"main">) {
  return <main className={cn("grid-canvas", className)} {...props} />;
}
