import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Opaque reading surface with
 * protruding 1px drafting hairlines extending past all four corners (via .optical-pane).
 * Never nest another blurred surface inside this frame, and clip scrolling content on a child.
 */
export function ViewfinderFrame({
  children,
  className,
  reticles = true,
  as: Tag = "div",
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  reticles?: boolean;
  as?: "div" | "section" | "article";
}) {
  return (
    <Tag className={cn("optical-pane relative", !reticles && "[--draft-ext:4px]", className)} {...props}>
      {children}
    </Tag>
  );
}
