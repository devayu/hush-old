"use client";

import type { MatrixResponse } from "@quickie/shared";
import { PlusIcon, UploadIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { EnvTabs } from "@/components/env/env-tabs";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { PixelHeading } from "@/components/q/pixel-heading";
import { AddValueDialog } from "@/components/secrets/add-value-dialog";
import { CopyFromDialog } from "@/components/secrets/copy-from-dialog";
import { FillMissingSheet } from "@/components/secrets/fill-missing-sheet";
import { MissingNudges } from "@/components/secrets/missing-nudge";
import { buttonVariants } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type MatrixSort, sortMatrixRows } from "@/lib/secrets";
import { cn } from "@/lib/utils";
import { type CellTarget, DiffMatrix } from "./diff-matrix";

type Named = { slug: string; name: string };

function Stat({ value, label, warn }: { value: number; label: string; warn?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <PixelHeading size={44} as="p" className={cn("tabular-nums", warn && "text-warning-text")}>
        {value.toLocaleString("en-US")}
      </PixelHeading>
      <p className="type-caption text-foreground-3">{label}</p>
    </div>
  );
}

/** `/[org]/[project]`: the comparison matrix (DESIGN §7). */
export function MatrixView({ org, project, matrix }: { org: Named; project: Named; matrix: MatrixResponse }) {
  const router = useRouter();
  const [sort, setSort] = React.useState<MatrixSort>("missing");
  const [fillEnv, setFillEnv] = React.useState<string | null>(null);
  const [copyEnv, setCopyEnv] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState<CellTarget | null>(null);

  const envs = React.useMemo(
    () => [...matrix.environments].sort((a, b) => a.position - b.position),
    [matrix.environments],
  );
  const rows = React.useMemo(() => sortMatrixRows(matrix.keys, sort), [matrix.keys, sort]);
  const base = `/${org.slug}/${project.slug}`;
  const first = envs[0]?.slug;
  const addEnv = envs.find((e) => e.slug === "dev")?.slug ?? first;

  const missingTotal = envs.reduce((n, e) => n + (matrix.missingByEnv[e.slug]?.length ?? 0), 0);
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
        <Link href={`${base}/${first}?import=1`} className={buttonVariants({ variant: "secondary" })}>
          <UploadIcon strokeWidth={1.5} aria-hidden="true" />
          <span className="max-sm:sr-only">Import .env</span>
        </Link>
        <Link href={`${base}/${addEnv}?new=1`} className={buttonVariants({ variant: "primary" })}>
          <PlusIcon strokeWidth={1.5} aria-hidden="true" />
          <span className="max-sm:sr-only">Add secret</span>
        </Link>
      </>
    ) : undefined;

  return (
    <>
      <PageHeader title={project.name} actions={headerActions} />
      <EnvTabs org={org.slug} project={project.slug} envs={envs} active={null} />

      {matrix.keys.length === 0 ? (
        <EmptyState
          title={`No secrets in ${project.slug} yet`}
          body={first ? `Add one, or paste a .env file into ${addEnv}.` : "Add an environment first."}
          action={
            addEnv && first ? (
              <div className="flex flex-wrap gap-2">
                <Link href={`${base}/${addEnv}?new=1`} className={buttonVariants({ variant: "primary" })}>
                  Add secret
                </Link>
                <Link href={`${base}/${addEnv}?import=1`} className={buttonVariants({ variant: "secondary" })}>
                  Import .env
                </Link>
              </div>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          <div className="flex gap-4">
            <div className="flex w-full max-w-xl gap-4 [&>*]:flex-1">
              <Stat value={matrix.keys.length} label="Keys" />
              <Stat value={envs.length} label="Environments" />
              <Stat value={missingTotal} label="Missing" warn={missingTotal > 0} />
            </div>
          </div>

          <MissingNudges items={nudges} onFill={setFillEnv} onCopyFrom={setCopyEnv} />

          <section aria-label="Matrix" className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-4 max-sm:flex-col max-sm:items-start">
              <p className="type-caption text-foreground-3 text-pretty">
                Missing means another environment has the key and this one doesn't.
              </p>
              <ToggleGroup
                type="single"
                value={sort}
                onValueChange={(v) => v && setSort(v as MatrixSort)}
                aria-label="Sort keys"
              >
                <ToggleGroupItem value="missing">Missing first</ToggleGroupItem>
                <ToggleGroupItem value="az">A–Z</ToggleGroupItem>
              </ToggleGroup>
            </div>
            <DiffMatrix
              projectName={project.slug}
              envs={envs}
              rows={rows}
              totalKeys={matrix.keys.length}
              missingByEnv={matrix.missingByEnv}
              onOpenSet={(t) => router.push(`${base}/${t.env}?key=${encodeURIComponent(t.key)}`)}
              onOpenMissing={setAdding}
            />
          </section>
        </div>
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
    </>
  );
}
