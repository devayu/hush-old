"use client";

import { DEFAULT_API_URL, SITE_URL } from "@hush/shared";
import { ChevronDownIcon } from "lucide-react";
import { Accordion } from "radix-ui";
import * as React from "react";
import { Code } from "@/components/q/code";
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
        Read values in server code with <Code>process.env.DATABASE_URL</Code>. Keep private keys out of client code and
        variables starting with <Code>NEXT_PUBLIC_</Code>.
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
      <Accordion.Content className="q-panel-in">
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
  step: string;
  onStep: (step: string) => void;
  way: GuideWay;
  onWay: (way: GuideWay) => void;
  showingToken: boolean;
};

/** The CLI already talks to hosted hush. Any other copy has to be named. */
export const apiFlag = (apiUrl: string) => (apiUrl === DEFAULT_API_URL ? "" : ` --api ${apiUrl}`);

export function AgentPrompt({ apiUrl, project, env }: { apiUrl: string; project?: string; env?: string }) {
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
                Paste this prompt into Claude Code, Codex or Cursor. It installs hush, brings in your keys and starts
                your app. You approve the sign-in yourself, and no value reaches the chat.
              </p>
              <AgentPrompt apiUrl={apiUrl} />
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
            <CliSteps apiUrl={apiUrl} step={step} onStep={onStep} showingToken={showingToken} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CliSteps({ apiUrl, step, onStep, showingToken }: Omit<GuideProps, "org" | "way" | "onWay">) {
  const api = apiFlag(apiUrl);
  return (
    <Accordion.Root type="single" collapsible value={step} onValueChange={onStep} className="border-t border-line">
      <Step id="install" number="01" title="Install hush">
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
      <Step id="login" number="02" title="Sign in">
        <p>
          Your browser opens a page with a code. Check that your terminal shows the same one, choose what this computer
          may do, and approve.
        </p>
        <Command>{`hush login${api}`}</Command>
        <p>
          The computer then shows up on this page, and you can revoke it here. It has to sign in again after 90 days.
        </p>
      </Step>
      <Step id="keys" number="03" title="Bring in your keys">
        <p>In the folder of one app. It finds the .env files, asks, and saves the keys in hush.</p>
        <Command>hush up</Command>
        <p>Or every project at once. You tick the ones you want, and nothing is sent before that.</p>
        <Command>hush scan ~/code</Command>
        <p>
          Both write <Code>.hush.json</Code>, which holds no secrets. Commit it, and on your next computer the folder
          already knows its project.
        </p>
      </Step>
      <Step id="run" number="04" title="Run your app">
        <RunApp />
      </Step>
      <Step id="manage" number="05" title="Change and check keys">
        <p>Set a value at a hidden prompt, and see which keys the code reads that hush doesn’t have.</p>
        <Command>hush set DATABASE_URL</Command>
        <Command>hush check</Command>
        <p>
          If a tool needs a file, export a local copy. This writes plaintext and adds the file to .gitignore if needed.
        </p>
        <Command>hush pull -o .env.local --add-gitignore</Command>
        <p>To disconnect this computer and clear its cache:</p>
        <Command>{`hush logout${api}`}</Command>
      </Step>
      <Step id="token" number="06" title="Servers and CI">
        <p>
          Nobody can approve a sign-in there, so use a token. Choose <strong>Create token</strong>, limit it to one
          project and environment, and choose <strong>Read only</strong>. For a one-off job, choose{" "}
          <strong>1 hour</strong>.
        </p>
        <p>
          Save it as <Code>HUSH_TOKEN</Code> in the secret settings of that server or CI, then put hush in front of the
          command.{showingToken ? " Keep the new token panel open until you have copied it." : null}
        </p>
        <Command>{`hush run${api} -p my-app -e prod -- node server.js`}</Command>
      </Step>
    </Accordion.Root>
  );
}
