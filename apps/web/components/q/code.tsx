import type * as React from "react";
import { cn } from "@/lib/utils";

/** A command, a key or a file name inside a sentence. */
export function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <code
      className={cn(
        "box-decoration-clone bg-code px-1 py-0.5 font-mono text-[0.9em] font-normal [word-spacing:-0.2em] text-foreground",
        className,
      )}
    >
      {children}
    </code>
  );
}
