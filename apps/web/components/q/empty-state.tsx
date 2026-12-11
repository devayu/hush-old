import type * as React from "react";
import { cn } from "@/lib/utils";
import { DitherBand } from "./dither";
import { PixelHeading } from "./pixel-heading";

type Props = {
  title: string;
  body: React.ReactNode;
  action?: React.ReactNode;
  caption?: React.ReactNode;
  className?: string;
};

/** Panel with the dither-ramp band on top, pixel-22 headline, body, optional action and caption. */
export function EmptyState({ title, body, action, caption, className }: Props) {
  return (
    <section className={cn("prism-panel border border-line", className)}>
      <DitherBand />
      <div className="flex flex-col items-start gap-4 p-8 max-sm:p-4">
        <PixelHeading size={22} as="h2" className="text-balance">
          {title}
        </PixelHeading>
        <p className="max-w-prose type-body text-foreground-2 text-pretty">{body}</p>
        {action}
        {caption ? <p className="type-caption text-foreground-3 text-pretty">{caption}</p> : null}
      </div>
    </section>
  );
}
