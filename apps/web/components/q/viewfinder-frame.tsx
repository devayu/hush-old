import type * as React from "react";
import { cn } from "@/lib/utils";

/** Opaque surface with hairlines that extend past its corners. Clip scrolling content on a child, or they are cut off. */
export function ViewfinderFrame({
  children,
  className,
  as: Tag = "div",
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  as?: "div" | "section" | "article";
}) {
  return (
    <Tag className={cn("optical-pane", className)} {...props}>
      {children}
    </Tag>
  );
}
