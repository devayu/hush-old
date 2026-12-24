"use client";

import { XIcon } from "lucide-react";
import * as React from "react";
import { closeSetupAction } from "@/app/(app)/[org]/actions";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { Button } from "@/components/ui/button";
import { SETUP_STEPS, type SetupStep } from "@/lib/setup";

export const STEP_TITLES: Record<SetupStep, string> = {
  project: "Create a project",
  secrets: "Add your secrets",
  computer: "Connect your computer",
  run: "Run your app",
};

/** One line on the project list for a setup that was left halfway. */
export function SetupStrip({ org, next, count }: { org: string; next: SetupStep; count: number }) {
  const [closed, setClosed] = React.useState(false);
  if (closed) return null;

  function close() {
    setClosed(true);
    document.getElementById("content")?.focus();
    // If this does not reach the server the line comes back next time, which is fine.
    closeSetupAction(org).catch(() => {});
  }

  return (
    <ViewfinderFrame
      as="section"
      aria-label="Guided setup"
      className="mb-5 flex min-h-bar items-center gap-x-4 gap-y-1 py-1.5 pr-1.5 pl-pane"
    >
      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 type-body">
        <span className="type-body-strong tabular-nums">
          Setup: {count} of {SETUP_STEPS.length} done
        </span>
        <span className="text-foreground-2">Next: {STEP_TITLES[next]}</span>
      </p>
      <Button asChild className="shrink-0">
        <WorkspaceLink href={`/${org}?setup`}>Continue</WorkspaceLink>
      </Button>
      <Button variant="ghost" size="icon" className="shrink-0" aria-label="Hide setup" onClick={close}>
        <XIcon strokeWidth={1.5} aria-hidden="true" />
      </Button>
    </ViewfinderFrame>
  );
}
