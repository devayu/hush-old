"use client";

import { LIMITS, type MatrixResponse } from "@hush/shared";
import { MoreHorizontalIcon, PlusIcon, UploadIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { EnvTabs } from "@/components/env/env-tabs";
import { EmptyState } from "@/components/q/empty-state";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { Pane, PaneBar } from "@/components/q/pane";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { NavigationProgress } from "@/components/q/workspace-link";
import { GuardedButton, useWritesBlocked } from "@/components/q/write-guard";
import { AddSecretForm } from "@/components/secrets/add-secret-row";
import { AddValueDialog } from "@/components/secrets/add-value-dialog";
import { AskDialog } from "@/components/secrets/ask-dialog";
import { CopyFromDialog } from "@/components/secrets/copy-from-dialog";
import { EditSecretDialog } from "@/components/secrets/edit-secret-dialog";
import { FillMissingSheet } from "@/components/secrets/fill-missing-sheet";
import { ImportSheet } from "@/components/secrets/import-sheet";
import { LinkKeysDialog } from "@/components/secrets/link-dialogs";
import { MissingNudges } from "@/components/secrets/missing-nudge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type MatrixSort, sortMatrixRows } from "@/lib/secrets";
import { cn } from "@/lib/utils";
import { type CellTarget, DiffMatrix } from "./diff-matrix";

type Named = { slug: string; name: string };

/** `/[org]/[project]`: the comparison matrix. */
export function MatrixView({
  org,
  project,
  matrix,
  vercel,
}: {
  org: Named;
  project: Named;
  matrix: MatrixResponse;
  /** One line about where the secrets go. */
  vercel?: React.ReactNode;
}) {
  const router = useRouter();
  const blocked = useWritesBlocked();
  const [opening, startOpening] = React.useTransition();
  const [sort, setSort] = React.useState<MatrixSort>("missing");
  const [focusedEnv, setFocusedEnv] = React.useState<string | null>(null);
  const [fillEnv, setFillEnv] = React.useState<string | null>(null);
  const [copyEnv, setCopyEnv] = React.useState<string | null>(null);
  const [linkEnv, setLinkEnv] = React.useState<string | null>(null);
  const [askEnv, setAskEnv] = React.useState<string | null>(null);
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
  const linkedIn = (env: string) => matrix.keys.filter((k) => k.cells[env]?.shared).map((k) => k.key);
  const currentProject = {
    slug: project.slug,
    name: project.name,
    envs: envs.map((e) => ({ slug: e.slug, position: e.position })),
  };

  // The matrix already contains the names and versions required by both forms.
  const [panel, setPanel] = React.useState<"add" | "import" | null>(null);
  const [editKey, setEditKey] = React.useState<string | null>(null);
  const addButton = React.useRef<HTMLButtonElement>(null);
  function closePanel() {
    setPanel(null);
    requestAnimationFrame(() => addButton.current?.focus());
  }

  const isFull = (env: string) => keysIn(env).length >= LIMITS.secretsPerEnvironment;
  const menu = [
    { label: "Use shared keys", open: setLinkEnv, off: isFull },
    { label: "Ask someone for a key", open: setAskEnv, off: isFull },
    { label: "Copy from another environment", open: setCopyEnv, off: () => false },
  ];

  const actions =
    addEnv && first ? (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="icon" aria-label={`More actions for ${project.name}`}>
              <MoreHorizontalIcon strokeWidth={1.5} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {/* The same entries as in an environment. Here, each asks which one first. */}
            {menu.map(({ label, open, off }) => (
              <DropdownMenuSub key={label}>
                <DropdownMenuSubTrigger disabled={blocked}>{label}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent aria-label={`${label}: environment`}>
                  {envs.map(({ slug }) => (
                    <DropdownMenuItem
                      key={slug}
                      disabled={blocked || off(slug)}
                      className="type-mono"
                      onSelect={() => open(slug)}
                    >
                      {slug}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <GuardedButton variant="secondary" onClick={() => setPanel("import")} aria-haspopup="dialog">
          <UploadIcon strokeWidth={1.5} aria-hidden="true" />
          <span className="max-sm:sr-only">Import .env</span>
        </GuardedButton>
        <GuardedButton
          variant="primary"
          ref={addButton}
          aria-expanded={panel === "add"}
          disabled={panel === "add"}
          onClick={() => setPanel("add")}
        >
          <PlusIcon strokeWidth={1.5} aria-hidden="true" />
          <span className="max-sm:sr-only">Add secret</span>
        </GuardedButton>
      </>
    ) : null;
  const editVersion =
    editKey && addEnv ? matrix.keys.find((row) => row.key === editKey)?.cells[addEnv]?.version : undefined;

  return (
    <Page fit>
      <PageHeader title={project.name} projectSlug={project.slug} status={vercel} actions={actions} />
      <div className="mb-4 shrink-0">
        <EnvTabs org={org.slug} project={project.slug} envs={envs} active={null} />
      </div>

      {panel === "add" && addEnv && (
        <ViewfinderFrame as="section" className="mb-4 shrink-0 p-pane">
          <h2 className="mb-3 type-title">Add a secret to {addEnv}</h2>
          <AddSecretForm
            target={target(addEnv)}
            existing={new Set(keysIn(addEnv))}
            onClose={closePanel}
            onAdded={() => {
              closePanel();
              router.refresh();
            }}
            onEditExisting={(key) => {
              const shared = matrix.keys.find((row) => row.key === key)?.cells[addEnv]?.shared;
              if (shared) router.push(`/${org.slug}/shared?key=${shared.key}`);
              else setEditKey(key);
            }}
            onUseShared={() => {
              setPanel(null);
              setLinkEnv(addEnv);
            }}
            onAsk={() => {
              setPanel(null);
              setAskEnv(addEnv);
            }}
          />
        </ViewfinderFrame>
      )}
      {editKey && addEnv && editVersion !== undefined && (
        <EditSecretDialog
          target={target(addEnv)}
          secretKey={editKey}
          version={editVersion}
          onClose={() => setEditKey(null)}
        />
      )}
      {panel === "import" && first && (
        <ImportSheet
          target={target(first)}
          existing={
            new Map(
              matrix.keys.flatMap(({ key, cells }) => (cells[first] ? [[key, cells[first].version] as const] : [])),
            )
          }
          linked={new Map(linkedIn(first).map((key) => [key, true]))}
          open
          onOpenChange={() => setPanel(null)}
        />
      )}
      {matrix.keys.length === 0 ? (
        panel !== "add" && (
          <EmptyState
            title={`No secrets in ${project.slug} yet`}
            body={first ? "Add them one at a time, or bring a whole file." : "Add an environment first."}
            action={
              addEnv && (
                <GuardedButton variant="secondary" onClick={() => setPanel("import")}>
                  Paste a .env file
                </GuardedButton>
              )
            }
          />
        )
      ) : (
        <Pane as="section" aria-label="Matrix">
          {opening ? <NavigationProgress className="top-0 bottom-auto z-20 text-accent-text" /> : null}
          <PaneBar>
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
          </PaneBar>
          {envs.length >= 4 ? (
            <fieldset
              aria-label="Focus environment column"
              className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 border-0 px-pane pb-3"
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
            onOpenSet={(t) => startOpening(() => router.push(`${base}/${t.env}?key=${encodeURIComponent(t.key)}`))}
            onOpenMissing={setAdding}
          />
        </Pane>
      )}

      {fillEnv ? (
        <FillMissingSheet
          target={target(fillEnv)}
          keys={matrix.missingByEnv[fillEnv] ?? []}
          onClose={() => setFillEnv(null)}
        />
      ) : null}
      {copyEnv ? (
        <CopyFromDialog
          target={target(copyEnv)}
          targetKeys={keysIn(copyEnv)}
          linkedKeys={linkedIn(copyEnv)}
          currentProject={currentProject}
          onClose={() => setCopyEnv(null)}
        />
      ) : null}
      {linkEnv ? (
        <LinkKeysDialog
          target={target(linkEnv)}
          items={
            new Map(
              matrix.keys.flatMap(({ key, cells }) => {
                const cell = cells[linkEnv];
                return cell ? [[key, { ...cell, key }] as const] : [];
              }),
            )
          }
          onClose={() => setLinkEnv(null)}
        />
      ) : null}
      {askEnv ? (
        <AskDialog
          target={target(askEnv)}
          existing={new Set(keysIn(askEnv))}
          missing={matrix.missingByEnv[askEnv] ?? []}
          onClose={() => setAskEnv(null)}
        />
      ) : null}
      <AddValueDialog
        target={adding ? target(adding.env) : null}
        secretKey={adding?.key ?? null}
        returnFocus={adding?.el}
        onClose={() => setAdding(null)}
      />
    </Page>
  );
}
