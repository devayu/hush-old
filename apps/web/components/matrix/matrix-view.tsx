"use client";

import type { MatrixResponse } from "@hush/shared";
import { PlusIcon, UploadIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { EnvTabs } from "@/components/env/env-tabs";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { AddValueDialog } from "@/components/secrets/add-value-dialog";
import { CopyFromDialog } from "@/components/secrets/copy-from-dialog";
import { FillMissingSheet } from "@/components/secrets/fill-missing-sheet";
import { MissingNudges } from "@/components/secrets/missing-nudge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type MatrixSort, sortMatrixRows } from "@/lib/secrets";
import { cn } from "@/lib/utils";
import { type CellTarget, DiffMatrix } from "./diff-matrix";

type Named = { slug: string; name: string };

/** `/[org]/[project]`: the comparison matrix (DESIGN §7). */
export function MatrixView({ org, project, matrix }: { org: Named; project: Named; matrix: MatrixResponse }) {
  const router = useRouter();
  const [sort, setSort] = React.useState<MatrixSort>("missing");
  const [focusedEnv, setFocusedEnv] = React.useState<string | null>(null);
  const [fillEnv, setFillEnv] = React.useState<string | null>(null);
  const [copyEnv, setCopyEnv] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState<CellTarget | null>(null);

  const envs = React.useMemo(
    () => [...matrix.environments].sort((a, b) => a.position - b.position),
    [matrix.environments],
  );
  const activeFocus = focusedEnv && envs.some((e) => e.slug === focusedEnv) ? focusedEnv : null;
  const visibleEnvs = React.useMemo(
    () => (activeFocus ? envs.filter((e) => e.slug === activeFocus) : envs),
    [envs, activeFocus],
  );
  const rows = React.useMemo(() => sortMatrixRows(matrix.keys, sort), [matrix.keys, sort]);
  const base = `/${org.slug}/${project.slug}`;
  const first = envs[0]?.slug;
  const addEnv = envs.find((e) => e.slug === "dev")?.slug ?? first;

  const nudges = envs
    .map((e) => ({
      env: e.slug,
      keys: matrix.missingByEnv[e.slug] ?? [],
      empty: !matrix.keys.some((k) => k.cells[e.slug]),
    }))
    .filter((n) => n.keys.length > 0);

  const target = (env: string) => ({ org: org.slug, project: project.slug, env });
  const keysIn = (env: string) => matrix.keys.filter((k) => k.cells[env]).map((k) => k.key);
  const currentProject = {
    slug: project.slug,
    name: project.name,
    envs: envs.map((e) => ({ slug: e.slug, position: e.position })),
  };

  const headerActions =
    addEnv && first ? (
      <>
        <Button asChild variant="secondary">
          <Link href={`${base}/${first}?import=1`}>
            <UploadIcon strokeWidth={1.5} aria-hidden="true" />
            <span className="max-sm:sr-only">Import .env</span>
          </Link>
        </Button>
        <Button asChild variant="primary">
          <Link href={`${base}/${addEnv}?new=1`}>
            <PlusIcon strokeWidth={1.5} aria-hidden="true" />
            <span className="max-sm:sr-only">Add secret</span>
          </Link>
        </Button>
      </>
    ) : undefined;

  return (
    <div>
      <PageHeader title={project.name} projectSlug={project.slug} actions={headerActions} />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <EnvTabs org={org.slug} project={project.slug} envs={envs} active={null} />
      </div>

      {matrix.keys.length === 0 ? (
        <EmptyState
          title={`No secrets in ${project.slug} yet`}
          body={first ? `Add one, or paste a .env file into ${addEnv}.` : "Add an environment first."}
          action={
            addEnv && first ? (
              <div className="flex flex-wrap gap-4">
                <Button asChild variant="primary">
                  <Link href={`${base}/${addEnv}?new=1`}>Add secret</Link>
                </Button>
                <Button asChild variant="secondary">
                  <Link href={`${base}/${addEnv}?import=1`}>Import .env</Link>
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : (
        <ViewfinderFrame as="section" aria-label="Matrix">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-3 sm:px-5">
            <MissingNudges items={nudges} onFill={setFillEnv} onCopyFrom={setCopyEnv} totalKeys={matrix.keys.length} />
            <ToggleGroup
              type="single"
              value={sort}
              onValueChange={(v) => v && setSort(v as MatrixSort)}
              aria-label="Sort keys"
              className="h-8 border-0 bg-surface max-sm:h-11 [&_button]:px-2.5 [&_button]:type-label"
            >
              <ToggleGroupItem value="missing">Missing first</ToggleGroupItem>
              <ToggleGroupItem value="az">A-Z</ToggleGroupItem>
            </ToggleGroup>
          </div>
          {envs.length >= 4 ? (
            <fieldset
              aria-label="Focus environment column"
              className="flex min-w-0 flex-wrap items-center gap-1.5 border-0 px-4 pb-3"
            >
              <span className="mr-1 type-caption text-foreground-3">Columns</span>
              <button
                type="button"
                aria-pressed={activeFocus === null}
                onClick={() => setFocusedEnv(null)}
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center border px-2.5 type-caption font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] max-sm:h-11",
                  activeFocus === null
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-line bg-plate text-foreground-2 hover:border-frame-strong hover:bg-hover hover:text-foreground",
                )}
              >
                All envs
              </button>
              {envs.map((env) => {
                const isFocused = activeFocus === env.slug;
                const envMissing = matrix.missingByEnv[env.slug]?.length ?? 0;
                return (
                  <button
                    key={env.slug}
                    type="button"
                    aria-pressed={isFocused}
                    onClick={() => setFocusedEnv(isFocused ? null : env.slug)}
                    className={cn(
                      "inline-flex h-8 cursor-pointer items-center gap-1.5 border px-2.5 type-caption transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] max-sm:h-11",
                      isFocused
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-line bg-plate text-foreground-2 hover:border-frame-strong hover:bg-hover hover:text-foreground",
                    )}
                  >
                    <span>{isFocused ? `Only ${env.slug}` : env.slug}</span>
                    {envMissing > 0 ? (
                      <span
                        className={cn("type-caption", isFocused ? "text-primary-foreground/80" : "text-foreground-3")}
                      >
                        -{envMissing}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </fieldset>
          ) : null}
          <DiffMatrix
            projectName={project.slug}
            envs={visibleEnvs}
            rows={rows}
            totalKeys={matrix.keys.length}
            missingByEnv={matrix.missingByEnv}
            onOpenSet={(t) => router.push(`${base}/${t.env}?key=${encodeURIComponent(t.key)}`)}
            onOpenMissing={setAdding}
          />
        </ViewfinderFrame>
      )}

      {fillEnv ? (
        <FillMissingSheet
          target={target(fillEnv)}
          keys={matrix.missingByEnv[fillEnv] ?? []}
          open
          onOpenChange={(o) => !o && setFillEnv(null)}
        />
      ) : null}
      {copyEnv ? (
        <CopyFromDialog
          target={target(copyEnv)}
          targetKeys={keysIn(copyEnv)}
          currentProject={currentProject}
          open
          onOpenChange={(o) => !o && setCopyEnv(null)}
        />
      ) : null}
      <AddValueDialog
        target={adding ? target(adding.env) : null}
        secretKey={adding?.key ?? null}
        returnFocus={adding?.el}
        onClose={() => setAdding(null)}
      />
    </div>
  );
}
