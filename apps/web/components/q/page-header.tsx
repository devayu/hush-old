import type * as React from "react";
import { DitherRule } from "./dither";
import { PixelHeading } from "./pixel-heading";

/** Shared screen header: pixel-33 title left, actions right, 2px dither rule, 24px spacing. */
export function PageHeader({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-6">
      <div className="flex h-11 items-center gap-4">
        <PixelHeading size={33} as="h1" className="flex-1">
          {title}
        </PixelHeading>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      <DitherRule />
    </header>
  );
}
