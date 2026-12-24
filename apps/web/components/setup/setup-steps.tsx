"use client";

import type { TokenCreateResponse } from "@hush/shared";
import { SITE_URL } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { createTokenAction } from "@/app/(app)/[org]/actions";
import { CreateProjectForm } from "@/components/projects/create-project-panel";
import { Command } from "@/components/q/command";
import { FieldError } from "@/components/q/field-error";
import { Mark } from "@/components/q/mark";
import { PendingLabel } from "@/components/q/pending-label";
import { PixelHeading } from "@/components/q/pixel-heading";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { AddSecretForm } from "@/components/secrets/add-secret-row";
import { EnvImportButton, EnvImportFields, useEnvImport } from "@/components/secrets/import-sheet";
import { ProofFields, useAccount, useProof } from "@/components/shell/account";
import { AgentPrompt, apiFlag, type Runner, runners } from "@/components/tokens/cli-guide";
import { TokenRevealOnce } from "@/components/tokens/token-reveal-once";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useRefreshWhile } from "@/components/vercel/target-state";
import { detailFor } from "@/lib/action-result";
import { type SetupProject, type SetupToken, setupToken } from "@/lib/setup";
import { STEP_TITLES } from "./setup-strip";

export type StepProps = {
  org: string;
  apiUrl: string;
  project: SetupProject;
  tokens: SetupToken[];
  created: TokenCreateResponse | null;
  setCreated: (created: TokenCreateResponse | null) => void;
  onNext: () => void;
  back: React.ReactNode;
  skip: React.ReactNode;
};

const LINK = "relative font-medium text-accent-text underline underline-offset-4";
/** At one read every 2.5 seconds, ten minutes. */
const LOGIN_POLLS = 240;
const NO_KEYS: ReadonlyMap<string, number> = new Map();
const NO_KEY_NAMES: ReadonlySet<string> = new Set();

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
      {start || end ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-line border-t px-4 py-3 sm:px-8">
          <div className="-ml-4">{start}</div>
          <div className="flex flex-wrap items-center gap-4">{end}</div>
        </div>
      ) : null}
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

export function ProjectStep({
  org,
  project,
  onNext,
  onCreated,
}: Omit<StepProps, "project"> & { project: SetupProject | null; onCreated: (slug: string) => void }) {
  if (project) {
    return (
      <Step
        title={STEP_TITLES.project}
        intro="A project holds the secrets for one app."
        end={<Continue onNext={onNext} />}
      >
        <Status kind="solid">
          <strong className="font-medium">{project.name}</strong> is ready.{" "}
          <WorkspaceLink className={LINK} href={`/${org}/${project.slug}`}>
            Open project
          </WorkspaceLink>
        </Status>
      </Step>
    );
  }
  return (
    <Step
      title={STEP_TITLES.project}
      intro="A project holds the secrets for one app. It starts with three environments: dev, staging and prod."
    >
      <CreateProjectForm org={org} onCreated={({ slug }) => onCreated(slug)} />
    </Step>
  );
}

type SecretsWay = "paste" | "hand";

export function SecretsStep({ org, project, onNext, back, skip }: StepProps) {
  const router = useRouter();
  const formId = React.useId();
  const filled = project.secretCount > 0;
  const [adding, setAdding] = React.useState(false);
  const [way, setWay] = React.useState<SecretsWay>("paste");
  const target = { org, project: project.slug, env: project.env };
  const place = (
    <>
      <code className="type-mono">{project.env}</code> in <strong className="font-medium">{project.name}</strong>
    </>
  );
  const state = useEnvImport(target, NO_KEYS, () => {
    router.refresh();
    onNext();
  });

  function added() {
    setAdding(false);
    router.refresh();
  }

  const form = (onClose: () => void) => (
    <AddSecretForm
      target={target}
      existing={NO_KEY_NAMES}
      onClose={onClose}
      onAdded={added}
      onEditExisting={() => router.push(`/${org}/${project.slug}/${project.env}`)}
    />
  );

  if (filled) {
    return (
      <Step
        title={STEP_TITLES.secrets}
        intro="Values are encrypted before they are saved. Copy them to staging and prod later from the project."
        start={back}
        end={
          <>
            {adding ? null : (
              <Button variant="ghost" size="form" onClick={() => setAdding(true)}>
                Add another
              </Button>
            )}
            <Continue onNext={onNext} />
          </>
        }
      >
        <Status kind="solid">
          <span className="tabular-nums">{project.secretCount}</span> {project.secretCount === 1 ? "secret" : "secrets"}{" "}
          in {place}.
        </Status>
        {adding ? form(() => setAdding(false)) : null}
      </Step>
    );
  }

  return (
    <Step
      title={STEP_TITLES.secrets}
      intro={<>They go to {place}. Nothing is saved until you add it.</>}
      start={back}
      end={
        <>
          {skip}
          {way === "paste" ? <EnvImportButton state={state} form={formId} /> : null}
        </>
      }
    >
      <ToggleGroup
        type="single"
        aria-label="How to add them"
        value={way}
        onValueChange={(v) => v && setWay(v as SecretsWay)}
        className="w-fit"
      >
        <ToggleGroupItem value="paste">Paste .env</ToggleGroupItem>
        <ToggleGroupItem value="hand">Add one by hand</ToggleGroupItem>
      </ToggleGroup>
      {way === "paste" ? (
        <form id={formId} onSubmit={state.onSubmit} noValidate className="flex flex-col gap-4">
          <EnvImportFields state={state} rows={9} fresh />
          {state.error ? (
            <p role="alert" className="type-caption text-destructive-text">
              {state.error}
            </p>
          ) : null}
        </form>
      ) : (
        form(() => setWay("paste"))
      )}
    </Step>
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

function TokenForm({
  org,
  project,
  onCreated,
}: Pick<StepProps, "org" | "project"> & { onCreated: (res: TokenCreateResponse) => void }) {
  const fail = useActionFailure();
  const id = React.useId();
  const proof = useProof();
  const nameRef = React.useRef<HTMLInputElement>(null);
  const [name, setName] = React.useState("My computer");
  const [errors, setErrors] = React.useState<{ name?: string; form?: string }>({});
  const [pending, setPending] = React.useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    const missing = proof.missing();
    if (missing.password || missing.code) proof.reject(missing);
    if (!name.trim()) {
      setErrors({ name: "Name is required." });
      nameRef.current?.focus();
      return;
    }
    setErrors({});
    if (missing.password || missing.code) return;
    setPending(true);
    const result = await createTokenAction(org, {
      name: name.trim(),
      scope: "read",
      project: project.slug,
      env: project.env,
      expiresInDays: 90,
      alerts: true,
      ...proof.body(),
    }).catch(() => null);
    setPending(false);
    if (!result) return void fail("network");
    if (result.ok) return onCreated(result.data);
    const err = result.error;
    if (fail(err) || proof.failed(err.code)) return;
    const nameError = err.status === 400 ? detailFor(err, "name") : undefined;
    setErrors(
      nameError
        ? { name: nameError }
        : {
            form:
              err.status === 429
                ? "Too many attempts. Try again in a minute."
                : err.message || "Couldn't create the token. Try again.",
          },
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <p className="type-body text-pretty text-foreground-2">
        A token lets this computer read <code className="type-mono">{project.env}</code> in {project.name} for 90 days.
        It can’t change anything.
      </p>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input
            ref={nameRef}
            id={`${id}-name`}
            autoComplete="off"
            spellCheck={false}
            maxLength={120}
            value={name}
            readOnly={pending}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${id}-name-error` : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setErrors({});
            }}
          />
          <FieldError id={`${id}-name-error`}>{errors.name}</FieldError>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <ProofFields proof={proof} disabled={pending} />
        </div>
      </div>
      {errors.form ? (
        <p role="alert" className="type-caption text-destructive-text">
          {errors.form}
        </p>
      ) : null}
      <GuardedButton
        type="submit"
        variant="primary"
        size="form"
        className="self-start"
        aria-busy={pending}
        disabled={pending}
      >
        <PendingLabel pending={pending} idle="Create token" busy="Creating…" />
      </GuardedButton>
    </form>
  );
}

export function ComputerStep({ org, apiUrl, project, tokens, created, setCreated, onNext, back, skip }: StepProps) {
  const router = useRouter();
  const account = useAccount();
  const [again, setAgain] = React.useState(false);
  // The token made in this step. Without it, an older one that already works would answer for it.
  const [madeId, setMadeId] = React.useState<string | null>(created?.meta.id ?? null);
  const made = tokens.find((t) => t.id === madeId);
  const found = setupToken(tokens, project);
  const used = made ? (made.lastUsedAt ? made : null) : created ? null : found.used;
  const waiting = made ?? found.waiting;
  const connected = used !== null && !again;
  // A token made a moment ago may not be in the list yet.
  const pending = created?.meta ?? (again ? null : waiting);
  useRefreshWhile(!connected && pending !== null, LOGIN_POLLS);

  // It has been pasted by now, so stop holding the token in the page.
  React.useEffect(() => {
    if (connected) setCreated(null);
  }, [connected, setCreated]);

  if (connected) {
    return (
      <Step
        title={STEP_TITLES.computer}
        intro="hush installs on each computer that runs your app."
        start={back}
        end={
          <>
            <Button variant="ghost" size="form" onClick={() => setAgain(true)}>
              Connect another
            </Button>
            <Continue onNext={onNext} />
          </>
        }
      >
        <Status kind="solid">
          Connected with <strong className="font-medium">{used.name}</strong>.
        </Status>
      </Step>
    );
  }

  return (
    <Step
      title={STEP_TITLES.computer}
      intro="The hush command gives your app its secrets when it starts, so there is no .env file to keep."
      start={back}
      end={skip}
    >
      <Part title="1. Install hush">
        <Command>{`curl -fsSL ${SITE_URL}/install | sh`}</Command>
        <p className="type-caption text-foreground-3">
          Needs macOS or Linux and Node.js 20 or newer. On Windows, use WSL.
        </p>
      </Part>
      <Part title="2. Create a token">
        {created ? (
          <TokenRevealOnce inset created={created} onClose={() => setCreated(null)} />
        ) : pending ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 type-body text-foreground-2 [overflow-wrap:anywhere]">
              {pending.name} is waiting to be used. If you no longer have it, create another.
            </p>
            <Button onClick={() => setAgain(true)}>Create another</Button>
          </div>
        ) : account ? (
          <TokenForm
            org={org}
            project={project}
            onCreated={(res) => {
              setCreated(res);
              setMadeId(res.meta.id);
              setAgain(false);
              router.refresh();
            }}
          />
        ) : null}
      </Part>
      {pending ? (
        <Part title="3. Sign in">
          <Command>{`hush login${apiFlag(apiUrl)}`}</Command>
          <p className="type-caption text-foreground-3">Paste the token at the hidden prompt and press Enter.</p>
          <Status kind="muted">Waiting for {pending.name} to sign in…</Status>
        </Part>
      ) : null}
    </Step>
  );
}

type RunWay = "agent" | "terminal";

export function RunStep({
  org,
  apiUrl,
  project,
  back,
  vercel,
  finish,
}: StepProps & { vercel: boolean; finish: React.ReactNode }) {
  const [way, setWay] = React.useState<RunWay>("terminal");
  const [runner, setRunner] = React.useState<Runner>("npm");
  return (
    <Step
      title={STEP_TITLES.run}
      intro="Do this in your app’s folder. You can run the commands or hand them to your coding agent."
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
            Paste this prompt into Claude Code, Codex or Cursor. It connects the folder to {project.name} and starts
            your app.
          </p>
          <AgentPrompt apiUrl={apiUrl} project={project.slug} env={project.env} />
        </div>
      ) : (
        <>
          <Part title="1. Connect the folder to your project">
            <Command>{`hush init -p ${project.slug} -e ${project.env}${apiFlag(apiUrl)}`}</Command>
            <p className="type-caption text-foreground-3">
              This writes <code className="type-mono-sm">.hush.json</code>, which holds no secrets. Commit it.
            </p>
          </Part>
          <Part title="2. Start your app">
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
          </Part>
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
