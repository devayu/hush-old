"use client";

import { SITE_URL } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { CreateProjectForm } from "@/components/projects/create-project-panel";
import { Command } from "@/components/q/command";
import { Mark } from "@/components/q/mark";
import { PixelHeading } from "@/components/q/pixel-heading";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { EnvImportButton, EnvImportFields, useEnvImport } from "@/components/secrets/import-sheet";
import { AgentPrompt, apiFlag, type Runner, runners } from "@/components/tokens/cli-guide";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useRefreshWhile } from "@/components/vercel/target-state";
import { plural } from "@/lib/secrets";
import { connectedAs, type SetupProject, type SetupToken } from "@/lib/setup";
import { STEP_TITLES } from "./setup-strip";

type StepProps = {
  org: string;
  onNext: () => void;
  back: React.ReactNode;
  skip: React.ReactNode;
};

const LINK = "relative font-medium text-accent-text underline underline-offset-4";
/** At one read every 2.5 seconds, ten minutes. */
const POLLS = 240;
const NO_KEYS: ReadonlyMap<string, number> = new Map();

/** The heading and body scroll; the way back and the way on stay in view. */
function Step({
  title,
  intro,
  start,
  end,
  children,
}: {
  title: string;
  intro: React.ReactNode;
  start?: React.ReactNode;
  end?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <>
      <div className="relative flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-8 fit:min-h-0 fit:overflow-y-auto">
        <div className="flex flex-col gap-2">
          <PixelHeading size={22} tabIndex={-1} className="outline-none">
            {title}
          </PixelHeading>
          <p className="max-w-prose type-body text-pretty text-foreground-2">{intro}</p>
        </div>
        {children}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-line border-t px-4 py-3 sm:px-8">
        <div className="-ml-4">{start}</div>
        <div className="flex flex-wrap items-center gap-4">{end}</div>
      </div>
    </>
  );
}

function Continue({ onNext }: { onNext: () => void }) {
  return (
    <Button variant="primary" size="form" onClick={onNext}>
      Continue
    </Button>
  );
}

function Status({ kind, children }: { kind: "solid" | "muted"; children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-baseline gap-2.5 type-body text-foreground">
      <Mark kind={kind} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 max-w-2xl flex-col gap-2.5">
      <h3 className="type-body-strong">{title}</h3>
      {children}
    </section>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="max-w-prose type-caption text-pretty text-foreground-3">{children}</p>;
}

export function ComputerStep({
  org,
  apiUrl,
  tokens,
  onNext,
  back,
  skip,
}: StepProps & { apiUrl: string; tokens: SetupToken[] }) {
  // Computers that were connected before this person asked for another.
  const [known, setKnown] = React.useState<ReadonlySet<string>>(new Set());
  const connected = connectedAs(tokens, known);
  useRefreshWhile(!connected, POLLS);

  if (connected) {
    return (
      <Step
        title={STEP_TITLES.computer}
        intro="hush installs on each computer that runs your apps."
        start={back}
        end={
          <>
            <Button variant="ghost" size="form" onClick={() => setKnown(new Set(tokens.map((t) => t.id)))}>
              Connect another
            </Button>
            <Continue onNext={onNext} />
          </>
        }
      >
        <Status kind="solid">
          Connected: <strong className="font-medium">{connected.name}</strong>.
        </Status>
      </Step>
    );
  }
  return (
    <Step
      title={STEP_TITLES.computer}
      intro="The hush command brings in your keys and hands them to your app when it starts."
      start={back}
      end={known.size > 0 ? <Continue onNext={onNext} /> : skip}
    >
      <Part title="1. Install hush">
        <Command>{`curl -fsSL ${SITE_URL}/install | sh`}</Command>
        <Note>Needs macOS or Linux and Node.js 20 or newer. On Windows, use WSL.</Note>
      </Part>
      <Part title="2. Sign in">
        <Command>{`hush login${apiFlag(apiUrl)}`}</Command>
        <Note>
          Your browser opens a page with a code. Check that your terminal shows the same one, then approve. For a server
          or CI, make a token on the{" "}
          <WorkspaceLink className={LINK} href={`/${org}/tokens`}>
            Tokens page
          </WorkspaceLink>{" "}
          instead.
        </Note>
        <Status kind="muted">Waiting for your computer to sign in…</Status>
      </Part>
    </Step>
  );
}

type KeysWay = "one" | "all" | "browser";

const named = (projects: SetupProject[]) =>
  projects.length > 4
    ? `${projects
        .slice(0, 3)
        .map((p) => p.name)
        .join(", ")} and ${projects.length - 3} more`
    : projects.map((p) => p.name).join(", ");

export function KeysStep({
  org,
  projects,
  connected,
  made,
  onMade,
  onNext,
  back,
  skip,
}: StepProps & {
  projects: SetupProject[];
  connected: boolean;
  /** The project made on this page, which still needs its keys. */
  made: string | null;
  onMade: (slug: string) => void;
}) {
  const router = useRouter();
  const formId = React.useId();
  const filled = projects.filter((p) => p.total > 0);
  const [adding, setAdding] = React.useState(false);
  // The commands need a computer that is signed in, and a project made here still waits for its file.
  const [way, setWay] = React.useState<KeysWay>(connected && projects.length === filled.length ? "one" : "browser");
  const empty = projects.find((p) => p.slug === made && p.total === 0) ?? projects.find((p) => p.total === 0) ?? null;
  const state = useEnvImport({ org, project: empty?.slug ?? "", env: empty?.env ?? "dev" }, NO_KEYS, () => {
    router.refresh();
    onNext();
  });
  // Goes on after the first project, because a scan brings in one after the other.
  useRefreshWhile(connected && way !== "browser", POLLS);

  const status =
    filled.length > 0 ? (
      <Status kind="solid">
        <span className="tabular-nums">
          {plural(
            filled.reduce((n, p) => n + p.total, 0),
            "key",
            "keys",
          )}
        </span>{" "}
        in {named(filled)}.
      </Status>
    ) : null;

  if (status && !adding) {
    return (
      <Step
        title={STEP_TITLES.keys}
        intro="Every value is encrypted before it is saved."
        start={back}
        end={
          <>
            <Button variant="ghost" size="form" onClick={() => setAdding(true)}>
              Bring in more
            </Button>
            <Continue onNext={onNext} />
          </>
        }
      >
        {status}
      </Step>
    );
  }

  return (
    <Step
      title={STEP_TITLES.keys}
      intro="Each app becomes a project, with its own keys for dev, staging and prod."
      start={back}
      end={
        <>
          {status ? <Continue onNext={onNext} /> : skip}
          {way === "browser" && empty ? <EnvImportButton state={state} form={formId} /> : null}
        </>
      }
    >
      <ToggleGroup
        type="single"
        aria-label="How to bring them in"
        value={way}
        onValueChange={(v) => v && setWay(v as KeysWay)}
        className="w-fit"
      >
        <ToggleGroupItem value="one">One project</ToggleGroupItem>
        <ToggleGroupItem value="all">All of them</ToggleGroupItem>
        <ToggleGroupItem value="browser">In the browser</ToggleGroupItem>
      </ToggleGroup>
      {way === "one" ? (
        <Part title="In the folder of your app">
          <Command>hush up</Command>
          <Note>
            It finds your .env files, saves the keys in hush and checks that they arrived. It asks first, and your files
            stay where they are.
          </Note>
        </Part>
      ) : way === "all" ? (
        <Part title="With the folder that holds your projects">
          <Command>hush scan ~/code</Command>
          <Note>
            It lists every project that has .env files. You tick the ones to bring in, and nothing is sent before that.
            A key that several projects use can be kept once.
          </Note>
        </Part>
      ) : empty ? (
        <form id={formId} onSubmit={state.onSubmit} noValidate className="flex flex-col gap-4">
          <p className="type-body text-foreground-2">
            They go to <code className="type-mono">{empty.env}</code> in{" "}
            <strong className="font-medium text-foreground">{empty.name}</strong>.
          </p>
          <EnvImportFields state={state} rows={7} fresh />
          {state.error ? (
            <p role="alert" className="type-caption text-destructive-text">
              {state.error}
            </p>
          ) : null}
        </form>
      ) : (
        <CreateProjectForm
          org={org}
          onCreated={({ slug }) => {
            onMade(slug);
            router.refresh();
          }}
        />
      )}
      {way === "browser" ? null : connected ? (
        (status ?? <Status kind="muted">Waiting for your first project…</Status>)
      ) : (
        <Status kind="muted">Connect your computer first, or do it in the browser.</Status>
      )}
    </Step>
  );
}

type RunWay = "terminal" | "agent";

export function RunStep({
  org,
  apiUrl,
  project,
  madeHere,
  vercel,
  back,
  finish,
}: {
  org: string;
  apiUrl: string;
  project: SetupProject;
  /** Made on this page, so no folder knows about it yet. */
  madeHere: boolean;
  vercel: boolean;
  back: React.ReactNode;
  finish: React.ReactNode;
}) {
  const [way, setWay] = React.useState<RunWay>("terminal");
  const [runner, setRunner] = React.useState<Runner>("npm");
  const connect = <Command>{`hush init -p ${project.slug} -e ${project.env}${apiFlag(apiUrl)}`}</Command>;
  return (
    <Step
      title={STEP_TITLES.run}
      intro="Do this in your app’s folder. You can run the command or hand it to your coding agent."
      start={back}
      end={finish}
    >
      <ToggleGroup
        type="single"
        aria-label="How to run it"
        value={way}
        onValueChange={(v) => v && setWay(v as RunWay)}
        className="w-fit"
      >
        <ToggleGroupItem value="terminal">By hand</ToggleGroupItem>
        <ToggleGroupItem value="agent">With an agent</ToggleGroupItem>
      </ToggleGroup>
      {way === "agent" ? (
        <div className="flex max-w-2xl flex-col gap-3">
          <p className="type-body text-pretty text-foreground-2">
            Paste this prompt into Claude Code, Codex or Cursor. It puts hush in front of your start command, starts{" "}
            {project.name} and tells you which keys are missing.
          </p>
          <AgentPrompt apiUrl={apiUrl} project={project.slug} env={project.env} />
        </div>
      ) : (
        <>
          {madeHere ? (
            <Part title="1. Connect the folder to your project">
              {connect}
              <Note>
                This writes <code className="type-mono-sm">.hush.json</code>, which holds no secrets. Commit it.
              </Note>
            </Part>
          ) : null}
          <Part title={madeHere ? "2. Start your app" : "Start your app"}>
            <ToggleGroup
              type="single"
              aria-label="Start command"
              value={runner}
              onValueChange={(v) => v && setRunner(v as Runner)}
              className="w-fit"
            >
              {Object.keys(runners).map((r) => (
                <ToggleGroupItem key={r} value={r}>
                  {r}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Command key={runner}>{`hush run -- ${runners[runner]}`}</Command>
            <Note>Your app gets the values as environment variables. Nothing is written to a file.</Note>
          </Part>
          {madeHere ? null : (
            <Part title="Not connected to a project yet?">
              {connect}
              <Note>
                Only needed for a folder without <code className="type-mono-sm">.hush.json</code>.
              </Note>
            </Part>
          )}
        </>
      )}
      {vercel ? (
        <p className="type-body text-foreground-2">
          Deploying on Vercel?{" "}
          <WorkspaceLink className={LINK} href={`/${org}/vercel`}>
            Send your secrets there too
          </WorkspaceLink>
          .
        </p>
      ) : null}
    </Step>
  );
}
