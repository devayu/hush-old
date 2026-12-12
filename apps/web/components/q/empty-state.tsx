import type * as React from "react";
import { cn } from "@/lib/utils";
import { DitherBand } from "./dither";
import { PixelHeading } from "./pixel-heading";
import { PixelIcon } from "./pixel-icon";
import { ViewfinderFrame } from "./viewfinder-frame";

type Props = {
  icon?: "key" | "folder" | "log" | "lock";
  title: string;
  body: React.ReactNode;
  action?: React.ReactNode;
  caption?: React.ReactNode;
  className?: string;
};

/** Keep the Bayer ramp below the action and clear of the copy. */
export function EmptyState({ icon = "lock", title, body, action, caption, className }: Props) {
  return (
    <ViewfinderFrame as="section" className={cn(className)}>
      <div className="overflow-hidden">
        <div className="flex flex-col items-center gap-4 px-5 pt-10 pb-7 text-center sm:pt-14 sm:pb-10">
          <PixelIcon name={icon} className="mb-1 size-12 text-primary" />
          <PixelHeading
            size={22}
            as="h2"
            className="max-w-full text-balance [white-space:normal] [overflow-wrap:anywhere]"
          >
            {title}
          </PixelHeading>
          <p className="max-w-prose type-body text-foreground-2 text-pretty">{body}</p>
          {action && <div className="mt-2">{action}</div>}
          {caption ? <p className="type-caption text-foreground-3 text-pretty">{caption}</p> : null}
        </div>
        <DitherBand className="rotate-180 bg-primary opacity-50" />
      </div>
    </ViewfinderFrame>
  );
}
