"use client";

import type { ProjectListItem } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import {
  copySecretsAction,
  type EnvTarget,
  listProjectsAction,
  listSecretsAction,
} from "@/app/(app)/[org]/[project]/actions";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { copyPreview, plural } from "@/lib/secrets";

type ProjectOption = { slug: string; name: string; envs: { slug: string; position: number }[] };

type SourceKeys = { status: "idle" | "loading" | "error" } | { status: "ready"; keys: string[] };

/**
 * Copy secrets from another environment (this project by default). The preview
 * comes from key lists only; no value is read in the browser.
 */
export function CopyFromDialog({
  target,
  targetKeys,
  currentProject,
  open,
  onOpenChange,
}: {
  target: EnvTarget;
  targetKeys: string[];
  currentProject: ProjectOption;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [projects, setProjects] = React.useState<ProjectOption[] | null>(null);
  const [srcProject, setSrcProject] = React.useState(currentProject.slug);
  const [srcEnv, setSrcEnv] = React.useState<string>("");
  const [overwrite, setOverwrite] = React.useState(false);
  const [source, setSource] = React.useState<SourceKeys>({ status: "idle" });
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const projectOptions = projects ?? [currentProject];
  const project = projectOptions.find((p) => p.slug === srcProject) ?? currentProject;
  const envOptions = [...project.envs]
    .sort((a, b) => a.position - b.position)
    .filter((e) => !(project.slug === target.project && e.slug === target.env));

  // Reset on close; on open load other projects and pick the first other env.
  React.useEffect(() => {
    if (!open) {
      setSrcProject(currentProject.slug);
      setSrcEnv("");
      setOverwrite(false);
      setSource({ status: "idle" });
      setError(null);
      setPending(false);
      return;
    }
    let live = true;
    void listProjectsAction(target.org)
      .then((r) => {
        if (!live || !r.ok) return;
        setProjects(
          r.data.projects.map((p: ProjectListItem) => ({
            slug: p.slug,
            name: p.name,
            envs: p.envs.map((e) => ({ slug: e.slug, position: e.position })),
          })),
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, target.org, currentProject.slug]);

  // Default (or repair) the source env whenever the project changes.
  React.useEffect(() => {
    if (!open) return;
    if (!envOptions.some((e) => e.slug === srcEnv)) setSrcEnv(envOptions[0]?.slug ?? "");
  }, [open, envOptions, srcEnv]);

  // Source key list (metadata only).
  React.useEffect(() => {
    if (!open || !srcEnv) {
      setSource({ status: "idle" });
      return;
    }
    let live = true;
    setSource({ status: "loading" });
    listSecretsAction({ org: target.org, project: srcProject, env: srcEnv })
      .then((r) => {
        if (!live) return;
        setSource(r.ok ? { status: "ready", keys: r.data.secrets.map((s) => s.key) } : { status: "error" });
      })
      .catch(() => live && setSource({ status: "error" }));
    return () => {
      live = false;
    };
  }, [open, target.org, srcProject, srcEnv]);

  const preview = source.status === "ready" ? copyPreview(source.keys, targetKeys, overwrite) : null;
  const count = preview?.copy.length ?? 0;
  const from = srcProject === target.project ? srcEnv : `${srcProject} · ${srcEnv}`;
  const fromEnvLabel = srcEnv || "source";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || !preview || count === 0) return;
    setPending(true);
    setError(null);
    let result: Awaited<ReturnType<typeof copySecretsAction>>;
    try {
      result = await copySecretsAction(target, { fromProject: srcProject, fromEnv: srcEnv, overwrite });
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      const { copied, skipped } = result.data;
      const tail = skipped.length
        ? ` Skipped ${skipped.length} that already ${skipped.length === 1 ? "exists" : "exist"}.`
        : "";
      toast(`Copied ${plural(copied.length, "secret", "secrets")} from ${from} to ${target.env}.${tail}`);
      onOpenChange(false);
      router.refresh();
      return;
    }
    setPending(false);
    if (fail(result.error)) return;
    setError(result.error.message || "Couldn't copy the secrets. Try again.");
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy secrets into {target.env}</DialogTitle>
          <DialogDescription>Pick where to copy from. Keys come with their current values.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${ids}-project`}>Source project</Label>
              <Select value={srcProject} onValueChange={setSrcProject} disabled={pending}>
                <SelectTrigger id={`${ids}-project`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {projectOptions.map((p) => (
                    <SelectItem key={p.slug} value={p.slug}>
                      {p.name}
                      {p.slug === currentProject.slug ? " (this project)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${ids}-env`}>Source environment</Label>
              <Select value={srcEnv} onValueChange={setSrcEnv} disabled={pending || envOptions.length === 0}>
                <SelectTrigger id={`${ids}-env`} className="font-mono sm:text-[13px]">
                  <SelectValue placeholder="No other environments" />
                </SelectTrigger>
                <SelectContent>
                  {envOptions.map((e) => (
                    <SelectItem key={e.slug} value={e.slug} className="font-mono">
                      {e.slug}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id={`${ids}-overwrite`}
              checked={overwrite}
              onCheckedChange={(v) => setOverwrite(v === true)}
              disabled={pending}
            />
            <Label htmlFor={`${ids}-overwrite`} className="type-body">
              Overwrite keys that already exist
            </Label>
          </div>

          <div
            className="flex flex-col gap-1.5 border-l-2 border-l-warning bg-surface px-3.5 py-2.5"
            aria-live="polite"
          >
            {source.status === "loading" ? (
              <p className="type-caption text-foreground-3">Reading keys in {fromEnvLabel}…</p>
            ) : source.status === "error" ? (
              <p className="type-caption text-destructive-text">Couldn't read the keys in {fromEnvLabel}.</p>
            ) : preview ? (
              <p className="type-body tabular-nums text-foreground">
                {count} to copy
                {preview.existing.length > 0
                  ? overwrite
                    ? ` · ${preview.existing.length} will be overwritten`
                    : ` · ${preview.existing.length} already exist`
                  : ""}
              </p>
            ) : (
              <p className="type-caption text-foreground-3">Pick a source environment.</p>
            )}
            <p className="type-caption text-warning-text text-pretty">
              Values are copied as-is. Make sure {fromEnvLabel} values belong in {target.env}.
            </p>
          </div>

          {error ? (
            <p role="alert" className="type-caption text-destructive-text">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button variant="ghost" size="form" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <GuardedButton
              type="submit"
              variant="primary"
              size="form"
              aria-busy={pending}
              disabled={pending || count === 0}
            >
              <PendingLabel
                pending={pending}
                idle={`Copy ${plural(count, "secret", "secrets")} to ${target.env}`}
                busy="Copying…"
              />
            </GuardedButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
