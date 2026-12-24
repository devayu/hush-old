"use client";

import {
  VERCEL_TARGETS,
  type VercelLinkState,
  type VercelPlanResponse,
  type VercelProjectItem,
  type VercelTarget,
} from "@hush/shared";
import * as React from "react";
import { linkVercelAction, planVercelLinkAction, type VercelLinkInput } from "@/app/(app)/[org]/vercel/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { KeyList, SkippedKeys, TARGET_NAMES } from "./target-state";

export type HushProject = { slug: string; envs: string[] };

/** Not a possible slug, so it can stand for "nothing" in the menus. */
const NONE = "-";

const USUAL: Record<VercelTarget, string[]> = {
  production: ["prod", "production"],
  preview: ["staging", "preview"],
  development: [],
};

function startTargets(project: HushProject | undefined, link: VercelLinkState | null): Record<VercelTarget, string> {
  const pick = (target: VercelTarget) =>
    link
      ? link.targets.find((t) => t.target === target)?.env
      : project?.envs.find((env) => USUAL[target].includes(env));
  return {
    production: pick("production") ?? NONE,
    preview: pick("preview") ?? NONE,
    development: pick("development") ?? NONE,
  };
}

function Plan({ plan }: { plan: VercelPlanResponse }) {
  return (
    <ul className="reading-plate divide-y divide-line">
      {plan.targets.map((t) => (
        <li key={t.target} className="grid gap-1 py-3 type-body text-foreground-2">
          <p className="type-body-strong text-foreground">
            {TARGET_NAMES[t.target]} gets <span className="type-mono-sm">{t.env}</span>
          </p>
          <KeyList label="Added" keys={t.create} />
          <KeyList label="Replaced" keys={t.update} />
          {t.skipped.length > 0 ? <p>Left alone:</p> : null}
          <SkippedKeys skipped={t.skipped} />
          {t.create.length + t.update.length + t.skipped.length === 0 ? <p>Nothing changes now.</p> : null}
        </li>
      ))}
    </ul>
  );
}

/** Two steps: choose what goes where, then see what it changes in Vercel. Mount it to open it. */
export function LinkDialog({
  org,
  projects,
  link,
  vercel,
  opener,
  onClose,
}: {
  org: string;
  /** hush projects to choose from. One means the choice is made. */
  projects: HushProject[];
  /** The link to change, or null for a new one. */
  link: VercelLinkState | null;
  /** Vercel projects to choose from. One means the choice is made. */
  vercel: VercelProjectItem[];
  /** Gets the focus back. */
  opener: HTMLElement | null;
  onClose: (linked: VercelLinkState | null) => void;
}) {
  const id = React.useId();
  const fail = useActionFailure();
  const [slug, setSlug] = React.useState(projects.length === 1 ? projects[0]?.slug : undefined);
  const project = projects.find((p) => p.slug === slug);
  const only = vercel.length === 1 ? vercel[0] : undefined;
  const [vercelId, setVercelId] = React.useState(only?.id ?? vercel.find((v) => v.name === project?.slug)?.id ?? "");
  const [targets, setTargets] = React.useState(() => startTargets(project, link));
  const [plan, setPlan] = React.useState<VercelPlanResponse | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  const name = vercel.find((v) => v.id === vercelId)?.name ?? "";

  const env = (t: VercelTarget) => (targets[t] === NONE ? null : targets[t]);
  const input: VercelLinkInput = {
    vercelProject: vercelId,
    targets: { production: env("production"), preview: env("preview"), development: env("development") },
  };

  async function next(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!project) return setError("Choose a hush project.");
    if (!vercelId) return setError("Choose a Vercel project.");
    if (!Object.values(input.targets).some(Boolean)) return setError("Choose an environment for at least one row.");
    setPending(true);
    setError(null);
    if (!plan) {
      const res = await planVercelLinkAction(org, project.slug, input).catch(() => null);
      setPending(false);
      if (res?.ok) {
        setPlan(res.data);
        titleRef.current?.focus();
      } else if (!res) fail("network");
      else if (!fail(res.error)) setError(res.error.message);
      return;
    }
    const res = await linkVercelAction(org, project.slug, input).catch(() => null);
    setPending(false);
    if (res?.ok) onClose(res.data);
    else if (!res) fail("network");
    else if (!fail(res.error)) setError(res.error.message);
  }

  const adds = plan?.targets.some((t) => t.create.length > 0);
  const replaces = plan?.targets.some((t) => t.update.length > 0);
  const stops = link?.targets.some((t) => !input.targets[t.target]);

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose(null)}>
      <DialogContent
        className="gap-6 p-6 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          opener?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none [overflow-wrap:anywhere]">
            {plan ? `What changes in ${name}` : `Send ${projects.length === 1 ? project?.slug : "secrets"} to Vercel`}
          </DialogTitle>
          <DialogDescription className="text-pretty">
            {plan
              ? "After this, hush sends every change by itself. Your site uses new values from its next deploy."
              : "Choose which hush environment each part of the Vercel project gets."}
          </DialogDescription>
        </DialogHeader>
        <form id={id} onSubmit={next} noValidate className="grid gap-4">
          {plan ? (
            <>
              <Plan plan={plan} />
              {adds ? (
                <p className="type-body text-pretty text-foreground-2">
                  Vercel shows hush only what hush added. If one of these keys is already there, Vercel keeps its own
                  and hush tells you which.
                </p>
              ) : null}
              {replaces ? (
                <p className="type-body text-pretty text-warning-text">
                  hush can&apos;t read the replaced values out of Vercel. If you still need one, copy it into hush
                  first.
                </p>
              ) : null}
              {stops ? (
                <p className="type-body text-pretty text-foreground-2">
                  Variables hush already sent to the part you turned off stay in Vercel.
                </p>
              ) : null}
            </>
          ) : (
            <>
              {projects.length > 1 ? (
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-hush`}>hush project</Label>
                  <Select
                    value={slug ?? ""}
                    onValueChange={(v) => {
                      const chosen = projects.find((p) => p.slug === v);
                      setSlug(v);
                      setError(null);
                      setTargets(startTargets(chosen, link));
                    }}
                    disabled={pending}
                  >
                    <SelectTrigger id={`${id}-hush`}>
                      <SelectValue placeholder="Choose a project" />
                    </SelectTrigger>
                    <SelectContent>
                      {projects.map((p) => (
                        <SelectItem key={p.slug} value={p.slug}>
                          {p.slug}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <div className="grid gap-2">
                <Label htmlFor={`${id}-vercel`}>Vercel project</Label>
                {only ? (
                  <p id={`${id}-vercel`} className="type-mono-sm [overflow-wrap:anywhere]">
                    {only.name}
                  </p>
                ) : (
                  <Select value={vercelId} onValueChange={setVercelId} disabled={pending}>
                    <SelectTrigger id={`${id}-vercel`}>
                      <SelectValue placeholder="Choose a project" />
                    </SelectTrigger>
                    <SelectContent>
                      {vercel.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              {(project ? VERCEL_TARGETS : []).map((t) => (
                <div key={t} className="grid gap-2">
                  <Label htmlFor={`${id}-${t}`}>{TARGET_NAMES[t]}</Label>
                  <Select
                    value={targets[t]}
                    onValueChange={(v) => setTargets((all) => ({ ...all, [t]: v }))}
                    disabled={pending}
                  >
                    <SelectTrigger id={`${id}-${t}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Send nothing</SelectItem>
                      {project?.envs.map((e) => (
                        <SelectItem key={e} value={e}>
                          {e}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </>
          )}
          <p role="alert" className="type-body text-pretty text-destructive-text empty:hidden">
            {error}
          </p>
        </form>
        <DialogFooter>
          <Button
            variant="secondary"
            size="form"
            disabled={pending}
            onClick={() => {
              setError(null);
              if (plan) setPlan(null);
              else onClose(null);
            }}
          >
            {plan ? "Back" : "Cancel"}
          </Button>
          <GuardedButton type="submit" form={id} variant="primary" size="form" disabled={pending} aria-busy={pending}>
            {plan ? (
              <PendingLabel pending={pending} idle={link ? "Save link" : "Link and send"} busy="Saving…" />
            ) : (
              <PendingLabel pending={pending} idle="Review changes" busy="Asking Vercel…" />
            )}
          </GuardedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
