"use client";

import { CheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { closeSetupAction } from "@/app/(app)/[org]/actions";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { PendingLabel } from "@/components/q/pending-label";
import { PixelField } from "@/components/q/pixel-field";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  defaultProject,
  SETUP_STEPS,
  type SetupProject,
  type SetupStep,
  type SetupToken,
  setupProgress,
} from "@/lib/setup";
import { cn } from "@/lib/utils";
import { ComputerStep, KeysStep, RunStep } from "./setup-steps";

const RAIL: Record<SetupStep, { label: string; hint: string }> = {
  computer: { label: "Computer", hint: "Install hush and sign in" },
  keys: { label: "Keys", hint: "Bring in your .env files" },
  run: { label: "Run", hint: "Start your app with them" },
};

/** `/[org]?setup`: three steps from an empty account to an app that reads its secrets from hush. */
export function SetupView({
  org,
  projects,
  tokens,
  apiUrl,
  vercel,
}: {
  org: string;
  projects: SetupProject[];
  tokens: SetupToken[];
  apiUrl: string;
  vercel: boolean;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const [slug, setSlug] = React.useState<string | null>(null);
  const [made, setMade] = React.useState<string | null>(null);
  const project = projects.find((p) => p.slug === slug) ?? defaultProject(projects);
  const { done, next } = setupProgress(projects, tokens);
  const [step, setStep] = React.useState<SetupStep>(next);
  const [leaving, setLeaving] = React.useState<"skip" | "finish" | null>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const index = SETUP_STEPS.indexOf(step);
  const shownRef = React.useRef(step);

  React.useEffect(() => {
    if (shownRef.current === step) return;
    shownRef.current = step;
    // A step that opens with a field has already put the focus there.
    const panel = panelRef.current;
    if (!panel?.contains(document.activeElement)) panel?.querySelector("h2")?.focus();
  }, [step]);

  async function leave(how: "skip" | "finish") {
    if (leaving) return;
    setLeaving(how);
    try {
      await closeSetupAction(org);
    } catch {
      setLeaving(null);
      fail("network");
      return;
    }
    router.push(how === "finish" && project ? `/${org}/${project.slug}` : `/${org}`);
  }

  const skipTo = (to: SetupStep) => (
    <Button variant="ghost" size="form" onClick={() => setStep(to)}>
      Skip this step
    </Button>
  );
  const back =
    index > 0 ? (
      <Button variant="ghost" size="form" onClick={() => setStep(SETUP_STEPS[index - 1] as SetupStep)}>
        Back
      </Button>
    ) : null;

  return (
    <Page fit>
      <PageHeader
        title="Set up hush"
        meta={
          project && projects.length > 1 && step === "run" ? (
            <Select value={project.slug} onValueChange={setSlug}>
              <SelectTrigger aria-label="Project to set up" className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.slug} value={p.slug} className="font-mono text-[13px]">
                    {p.slug}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null
        }
        actions={
          <Button
            variant="ghost"
            aria-busy={leaving === "skip"}
            disabled={leaving !== null}
            onClick={() => void leave("skip")}
          >
            <PendingLabel pending={leaving === "skip"} idle="Skip setup" busy="Closing…" />
          </Button>
        }
      />
      <ViewfinderFrame className="grid min-w-0 lg:grid-cols-[264px_minmax(0,1fr)] fit:min-h-0 fit:max-h-[720px] fit:flex-1 fit:grid-rows-[minmax(0,1fr)]">
        <nav aria-label="Setup steps" className="on-cobalt relative isolate overflow-hidden p-2 lg:p-4">
          <PixelField />
          <ol className="relative grid grid-cols-3 gap-1 lg:grid-cols-1 lg:gap-2">
            {SETUP_STEPS.map((s, i) => {
              const current = s === step;
              const locked = s === "run" && !project;
              return (
                <li key={s} className="min-w-0">
                  <button
                    type="button"
                    aria-current={current ? "step" : undefined}
                    disabled={locked}
                    onClick={() => setStep(s)}
                    className={cn(
                      "group flex w-full min-w-0 items-center gap-x-3 gap-y-1.5 px-1 py-2 text-foreground outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 max-lg:flex-col lg:min-h-14 lg:px-3 lg:text-left",
                      current ? "bg-hover" : locked ? "cursor-default" : "hover:bg-hover",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid size-7 shrink-0 place-items-center border border-white type-label tabular-nums",
                        current ? "bg-white text-[var(--cobalt)]" : locked && "border-white/50",
                      )}
                    >
                      {done[s] ? <CheckIcon className="size-4" /> : i + 1}
                    </span>
                    <span className="flex min-w-0 flex-col max-lg:items-center">
                      <span className="type-label max-lg:text-[13px]">
                        {RAIL[s].label}
                        {done[s] ? <span className="sr-only"> (done)</span> : null}
                      </span>
                      <span className="type-caption text-foreground-3 max-lg:hidden">{RAIL[s].hint}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div ref={panelRef} key={step} className="flex min-w-0 flex-col fit:min-h-0">
          {step === "computer" ? (
            <ComputerStep
              org={org}
              apiUrl={apiUrl}
              tokens={tokens}
              onNext={() => setStep(done.keys ? "run" : "keys")}
              back={back}
              skip={skipTo(done.keys ? "run" : "keys")}
            />
          ) : step === "keys" || !project ? (
            <KeysStep
              org={org}
              projects={projects}
              connected={done.computer}
              made={made}
              onMade={(slug) => {
                setMade(slug);
                setSlug(slug);
              }}
              // The app can't start with them before there is a computer.
              onNext={() => setStep(done.computer ? "run" : "computer")}
              back={back}
              skip={project ? skipTo("run") : null}
            />
          ) : (
            <RunStep
              org={org}
              apiUrl={apiUrl}
              project={project}
              madeHere={made === project.slug}
              vercel={vercel}
              back={back}
              finish={
                <Button
                  variant="primary"
                  size="form"
                  aria-busy={leaving === "finish"}
                  disabled={leaving !== null}
                  onClick={() => void leave("finish")}
                >
                  <PendingLabel pending={leaving === "finish"} idle="Finish setup" busy="Finishing…" />
                </Button>
              }
            />
          )}
        </div>
      </ViewfinderFrame>
    </Page>
  );
}
