"use client";

import type { TokenMeta } from "@hush/shared";
import { CheckIcon, ChevronDownIcon, CopyIcon, TerminalIcon } from "lucide-react";
import { Accordion } from "radix-ui";
import * as React from "react";
import { toast } from "sonner";
import { PixelField } from "@/components/q/pixel-field";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

function Command({ children: command }: { children: string }) {
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      toast("Select the command and copy it manually.");
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-2 bg-surface py-1 pr-1 pl-3 text-foreground">
      <code className="min-w-0 flex-1 select-all py-2 type-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
        {command}
      </code>
      <Button size="icon" variant="ghost" aria-label={copied ? "Copied" : `Copy ${command}`} onClick={copy}>
        {copied ? <CheckIcon className="q-check" /> : <CopyIcon />}
      </Button>
    </div>
  );
}

const runners = { npm: "npm run dev", Bun: "bun run dev", pnpm: "pnpm dev", Node: "node server.js" };
type Runner = keyof typeof runners;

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
        <Accordion.Trigger className="flex min-h-14 w-full items-center gap-3 text-left text-foreground-2 transition-colors hover:text-foreground data-[state=open]:text-foreground">
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center type-pixel-11 text-foreground-3 transition-colors group-data-[state=open]:bg-primary group-data-[state=open]:text-white"
          >
            {number}
          </span>
          <span className="flex-1 text-[15px] font-medium group-data-[state=open]:font-semibold">{title}</span>
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 text-foreground-3 motion-safe:transition-transform group-data-[state=open]:rotate-180"
          />
        </Accordion.Trigger>
      </Accordion.Header>
      <Accordion.Content className="cli-step overflow-hidden">
        <div className="flex flex-col gap-3 pb-5 type-body leading-[1.55] text-foreground-2 sm:pl-9 [&_p_code]:type-mono [&_p_code]:text-foreground [&_p_code]:[overflow-wrap:anywhere]">
          {children}
        </div>
      </Accordion.Content>
    </Accordion.Item>
  );
}

type GuideProps = {
  org: string;
  apiUrl: string;
  target: Pick<TokenMeta, "projectSlug" | "envSlug"> | null;
  step: string;
  onStep: (step: string) => void;
  showingToken: boolean;
};

export function CliGuide({ org, apiUrl, target, step, onStep, showingToken }: GuideProps) {
  const init = target?.projectSlug ? `hush init -p ${target.projectSlug} -e ${target.envSlug ?? "dev"}` : "hush init";
  return (
    <aside
      id="how-to-use"
      tabIndex={-1}
      aria-labelledby="guide-title"
      className="min-w-0 scroll-mt-6 outline-none xl:border-l xl:border-line xl:pl-9"
    >
      <div className="mb-5 flex items-center gap-3">
        <span className="relative grid size-10 shrink-0 place-items-center overflow-hidden bg-primary text-white">
          <PixelField compact />
          <TerminalIcon aria-hidden="true" className="size-5" />
        </span>
        <h2 id="guide-title" className="text-xl font-semibold tracking-tight">
          How to use the CLI
        </h2>
      </div>
      <Accordion.Root type="single" collapsible value={step} onValueChange={onStep} className="border-t border-line">
        <Step id="install" number="01" title="Set up the CLI">
          <p>Check whether Hush is already installed.</p>
          <Command>hush --version</Command>
          <details>
            <summary className="w-fit cursor-pointer font-medium text-accent-text underline decoration-frame underline-offset-4">
              Command not found?
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              <p>
                On macOS or Linux, install{" "}
                <a className="underline underline-offset-2" href="https://bun.sh" target="_blank" rel="noreferrer">
                  Bun
                </a>
                . You’ll need access to the private Hush repository. Skip cloning if you already have it.
              </p>
              <Command>git clone https://github.com/devayu/hush.git</Command>
              <Command>cd hush</Command>
              <p>In the Hush repository root, run these commands in zsh or bash.</p>
              <Command>{`bun install --frozen-lockfile
alias hush="bun --no-env-file '$PWD/apps/cli/src/index.ts'"`}</Command>
              <p>
                For future terminals, save the alias in <code>~/.zshrc</code> or <code>~/.bashrc</code> with the full
                repository path in place of <code>$PWD</code>.
              </p>
            </div>
          </details>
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
            Use read and write access only to make changes from the CLI. Keep the new token panel open until you sign
            in.
          </p>
        </Step>
        <Step id="login" number="04" title="Sign in from your terminal">
          <p>Run this first. When the hidden prompt appears, copy your token, paste it and press Enter.</p>
          <Command>{`hush login --api ${apiUrl}`}</Command>
          {showingToken && (
            <a className="w-fit font-medium text-accent-text underline underline-offset-4 xl:hidden" href="#new-token">
              Back to your new token
            </a>
          )}
          <p>Check which account and permissions you’re using.</p>
          <Command>{`hush whoami --api ${apiUrl}`}</Command>
        </Step>
        <Step id="link" number="05" title="Connect your project">
          <p>In your app’s root folder, run this once{target?.projectSlug ? "." : " and choose your project."}</p>
          <Command>{`${init} --api ${apiUrl}`}</Command>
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
            If a tool needs a file, export a local copy. This writes plaintext and adds the file to .gitignore if
            needed.
          </p>
          <Command>hush pull -o .env.local --add-gitignore</Command>
          <p>
            To disconnect this machine and clear its cache, run the command below. To retire a token or replace an
            exposed one, choose <strong>Revoke</strong> on this page.
          </p>
          <Command>{`hush logout --keep-token --api ${apiUrl}`}</Command>
        </Step>
      </Accordion.Root>
    </aside>
  );
}
