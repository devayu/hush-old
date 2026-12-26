"use client";

import { PauseIcon, PlayIcon } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";

/** Stops the drawings that repeat, everywhere on the page. They then stand there finished. */
export function MotionToggle() {
  const [off, setOff] = React.useState(false);
  // Another page starts with everything moving again, as this button does.
  React.useEffect(() => () => document.documentElement.removeAttribute("data-still-drawings"), []);
  const Icon = off ? PlayIcon : PauseIcon;
  return (
    <Button
      variant="ghost"
      onClick={() => {
        document.documentElement.toggleAttribute("data-still-drawings", !off);
        setOff(!off);
      }}
      className="-mr-3 shrink-0 gap-2 text-foreground-2 motion-reduce:hidden"
    >
      <Icon aria-hidden="true" className="size-4" />
      <span>
        {off ? "Play" : "Pause"}
        <span className="sr-only"> motion</span>
      </span>
    </Button>
  );
}
