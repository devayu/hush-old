"use client";

import { DEFAULT_API_URL, SITE_URL, type TokenMeta } from "@hush/shared";
import { ChevronDownIcon } from "lucide-react";
import { Accordion } from "radix-ui";
import * as React from "react";
import { Command } from "@/components/q/command";
import { CopyPrompt } from "@/components/q/copy-prompt";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { promptFor } from "@/lib/agent-prompt";

/** How each tool starts an app. */
export const runners = { npm: "npm run dev", Bun: "bun run dev", pnpm: "pnpm dev", Node: "node server.js" };
export type Runner = keyof typeof runners;

function RunApp() {
  const [runner, setRunner] = React.useState<Runner>("npm");
  return (
    <>
      <p>Start your app from its project folder. Choose the command you normally use.</p>
      <ToggleGroup
        type="single"
        aria-label="Start command"
        value={runner}
        onValueChange={(v) => {
          if (v) setRunner(v as Runner);
        }}
        className="w-full border-0 bg-transparent p-0"
      >
        {Object.keys(runners).map((r) => (
          <ToggleGroupItem className="flex-1 px-2" key={r} value={r}>
            {r}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Command key={runner}>{`hush run -- ${runners[runner]}`}</Command>
      <p>
        Read values in server code with <code>process.env.DATABASE_URL</code>. Keep private keys out of client code and
        variables starting with <code>NEXT_PUBLIC_</code>.
      </p>
      <p>After changing a secret, restart with fresh values.</p>
      <Command key={`refresh-${runner}`}>{`hush run --refresh -- ${runners[runner]}`}</Command>
    </>
  );
}

function Step({
  id,
  number,
  title,
  children,
}: {
  id: string;
  number: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Accordion.Item value={id} className="group min-w-0 border-b border-line">
      <Accordion.Header>
        <Accordion.Trigger className="flex min-h-11 w-full items-center gap-3 text-left text-foreground-2 transition-colors hover:text-foreground data-[state=open]:text-foreground">
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center type-pixel-11 text-foreground-3 transition-colors group-data-[state=open]:bg-primary group-data-[state=open]:text-white"
          >
            {number}
          </span>
          <span className="flex-1 type-body-strong">{title}</span>
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 text-foreground-3 motion-safe:transition-transform group-data-[state=open]:rotate-180"
          />
        </Accordion.Trigger>
      </Accordion.Header>
      <Accordion.Content className="cli-step overflow-hidden">
        <div className="flex flex-col gap-2.5 pb-4 type-body text-foreground-2 sm:pl-9 [&_p_code]:type-mono [&_p_code]:text-foreground [&_p_code]:[overflow-wrap:anywhere]">
          {children}
        </div>
      </Accordion.Content>
    </Accordion.Item>
  );
}

export type GuideWay = "agent" | "terminal";

type GuideProps = {
  org: string;
  apiUrl: string;
  target: Pick<TokenMeta, "projectSlug" | "envSlug"> | null;
  step: string;
  onStep: (step: string) => void;
  way: GuideWay;
  onWay: (way: GuideWay) => void;
  showingToken: boolean;
};

/** The CLI already talks to hosted hush. Any other copy has to be named. */
export const apiFlag = (apiUrl: string) => (apiUrl === DEFAULT_API_URL ? "" : ` --api ${apiUrl}`);

export function AgentPrompt({
  apiUrl,
  project,
  env,
}: {
  apiUrl: string;
  project?: string | null;
  env?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <CopyPrompt size="form" text={promptFor({ apiUrl, project, env })} />
      {/* A new tab, because leaving this page would lose a token that is only shown once. */}
      <a
        href="/agents"
        target="_blank"
        rel="noreferrer"
        className="flex min-h-9 items-center type-body-strong text-accent-text underline underline-offset-4 max-sm:min-h-11"
      >
        Read the prompt
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </div>
  );
}

/** Opens beside the token list, over the page, so the list and a new token stay where they are. */
export function CliGuide({
  open,
  onOpenChange,
  org,
  apiUrl,
  target,
  step,
  onStep,
  way,
  onWay,
  showingToken,
  openerRef,
}: GuideProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openerRef: React.RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="w-[560px] max-w-full max-sm:w-full"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          openerRef.current?.focus();
        }}
      >
        <div className="flex shrink-0 flex-col gap-4 border-line border-b p-6">
          <SheetTitle className="pr-10">Set up a computer</SheetTitle>
          <ToggleGroup
            type="single"
            aria-label="How to set it up"
            value={way}
            onValueChange={(v) => v && onWay(v as GuideWay)}
          >
            <ToggleGroupItem value="agent">With an agent</ToggleGroupItem>
            <ToggleGroupItem value="terminal">By hand</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto p-6">
          {way === "agent" ? (
            <div className="flex flex-col items-start gap-4">
              <p className="max-w-prose type-body text-pretty text-foreground-2">
                Paste this prompt into Claude Code, Codex or Cursor. It installs hush, connects your project and starts
                your app. You sign in yourself, so your token stays out of the chat.
              </p>
              <AgentPrompt apiUrl={apiUrl} project={target?.projectSlug} env={target?.envSlug} />
              {showingToken ? null : (
                <p className="type-body text-foreground-2">
                  First time?{" "}
                  <WorkspaceLink
                    className="relative font-medium text-accent-text underline underline-offset-4"
                    href={`/${org}?setup`}
                  >
                    Use the guided setup
                  </WorkspaceLink>
                  .
                </p>
              )}
            </div>
          ) : (
            <CliSteps
              org={org}
              apiUrl={apiUrl}
              target={target}
              step={step}
              onStep={onStep}
              showingToken={showingToken}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CliSteps({ org, apiUrl, target, step, onStep, showingToken }: Omit<GuideProps, "way" | "onWay">) {
  const init = target?.projectSlug ? `hush init -p ${target.projectSlug} -e ${target.envSlug ?? "dev"}` : "hush init";
  const api = apiFlag(apiUrl);
  return (
    <Accordion.Root type="single" collapsible value={step} onValueChange={onStep} className="border-t border-line">
      <Step id="install" number="01" title="Set up the CLI">
        <p>
          Paste this into your terminal. It works on macOS and Linux, and needs{" "}
          <a
            className="text-accent-text underline underline-offset-4"
            href="https://nodejs.org/en/download"
            target="_blank"
            rel="noreferrer"
          >
            Node.js 20 or newer
          </a>
          . On Windows, use WSL.
        </p>
        <Command>{`curl -fsSL ${SITE_URL}/install | sh`}</Command>
        <p>Check that it worked. If the command isn’t found, open a new terminal and try again.</p>
        <Command>hush --version</Command>
        <p>To update hush later, run the first command again.</p>
      </Step>
      <Step id="project" number="02" title="Add your secrets">
        <p>
          Open{" "}
          {showingToken ? (
            "Projects"
          ) : (
            <WorkspaceLink
              className="relative font-medium text-accent-text underline underline-offset-4"
              href={`/${org}`}
            >
              Projects
            </WorkspaceLink>
          )}{" "}
          and create or select your app. Choose the <code>dev</code> environment, then use <strong>Add secret</strong>{" "}
          or <strong>Import .env</strong>.
        </p>
        <p>
          Use a separate project for each app. Keep production values in <code>prod</code>.
        </p>
      </Step>
      <Step id="token" number="03" title="Create a token">
        <p>
          Choose <strong>Create token</strong> and name it after your device. Select your project and environment, set
          an expiry and choose <strong>Read only</strong> to run your app.
        </p>
        <p>
          For a one-off job, choose <strong>1 hour</strong>. Use read and write access only to make changes from the
          CLI. Keep the new token panel open until you sign in.
        </p>
      </Step>
      <Step id="login" number="04" title="Sign in from your terminal">
        <p>Run this first. When the hidden prompt appears, copy your token, paste it and press Enter.</p>
        <Command>{`hush login${api}`}</Command>
        <p>Check which account and permissions you’re using.</p>
        <Command>{`hush whoami${api}`}</Command>
      </Step>
      <Step id="link" number="05" title="Connect your project">
        <p>In your app’s root folder, run this once{target?.projectSlug ? "." : " and choose your project."}</p>
        <Command>{`${init}${api}`}</Command>
        <p>
          Hush saves the target in <code>.hush.json</code>. It contains no secrets. The default environment is{" "}
          <code>dev</code>. Use <code>-e staging</code> for staging if your token allows it.
        </p>
        <p>Verify the key names without printing values.</p>
        <Command>hush ls</Command>
      </Step>
      <Step id="run" number="06" title="Run your app">
        <RunApp />
      </Step>
      <Step id="manage" number="07" title="Manage keys and access">
        <p>
          With write access, set a value at a hidden prompt or import a file. Existing keys are skipped during import.
        </p>
        <Command>hush set DATABASE_URL</Command>
        <Command>hush import .env</Command>
        <p>
          If a tool needs a file, export a local copy. This writes plaintext and adds the file to .gitignore if needed.
        </p>
        <Command>hush pull -o .env.local --add-gitignore</Command>
        <p>
          To disconnect this machine and clear its cache, run the command below. To retire a token or replace an exposed
          one, choose <strong>Revoke</strong> on this page.
        </p>
        <Command>{`hush logout --keep-token${api}`}</Command>
      </Step>
    </Accordion.Root>
  );
}
