"use client";

import { type MatrixCell, SHARED_PROJECT, type SharedKeyItem, type SharedKeyUse } from "@hush/shared";
import { MoreHorizontalIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { GuardedButton, useWritesBlocked } from "@/components/q/write-guard";
import { DeleteSecretDialog } from "@/components/secrets/delete-dialogs";
import { EditSecretDialog } from "@/components/secrets/edit-secret-dialog";
import { UnlinkDialog } from "@/components/secrets/link-dialogs";
import { useRevealScope, WorkspaceContext } from "@/components/secrets/reveal";
import { useSecretValue } from "@/components/secrets/secret-row";
import { VersionsSheet } from "@/components/secrets/versions-sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { actorName, plural, projectsUsing, spokenAge } from "@/lib/secrets";
import { AddSharedDialog } from "./add-shared-dialog";
import { LinkProjectsDialog } from "./link-projects-dialog";

type Env = { slug: string; name: string };
type Step =
  | { do: "edit" | "delete" | "history" | "add"; env: string }
  | { do: "unlink"; use: SharedKeyUse }
  | { do: "link" }
  | null;

function ValueRow({
  name,
  env,
  cell,
  inUse,
  onStep,
}: {
  name: string;
  env: string;
  cell: MatrixCell;
  inUse: boolean;
  onStep: (step: Step) => void;
}) {
  const blocked = useWritesBlocked();
  const { value, buttons } = useSecretValue(name);
  return (
    <li className="flex min-w-0 items-center gap-3 border-line border-b py-1.5 last:border-b-0">
      <span className="w-16 shrink-0 truncate type-body-strong">{env}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {value}
        <span className="truncate type-caption tabular-nums text-foreground-3" suppressHydrationWarning>
          v{cell.version} · {spokenAge(cell.updatedAt)} by {actorName(cell.updatedBy)}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {buttons}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="max-md:size-11" aria-label={`More actions for ${env}`}>
              <MoreHorizontalIcon strokeWidth={1.5} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={blocked} onSelect={() => onStep({ do: "edit", env })}>
              Edit value
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onStep({ do: "history", env })}>Version history</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={blocked || inUse}
              onSelect={() => onStep({ do: "delete", env })}
            >
              {inUse ? "Delete, once nothing uses it" : "Delete"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

/** One shared key: a value for each environment, then where it is used. */
export function SharedKeySheet({
  org,
  item,
  environments,
  onClose,
}: {
  org: string;
  item: SharedKeyItem;
  environments: Env[];
  onClose: () => void;
}) {
  const router = useRouter();
  const { announce, hideSignal, confirm, node } = useRevealScope();
  const [step, setStep] = React.useState<Step>(null);
  const { key, usedBy, lastRead } = item;
  const targets = React.useMemo(
    () => new Map(environments.map(({ slug }) => [slug, { org, project: SHARED_PROJECT, env: slug }])),
    [org, environments],
  );
  const projects = projectsUsing(usedBy);
  const prodProjects = projectsUsing(usedBy.filter((u) => u.sharedEnv === "prod"));
  const done = () => setStep(null);

  const target = step && "env" in step ? targets.get(step.env) : undefined;
  const cell = step && "env" in step ? item.values[step.env] : undefined;

  return (
    <>
      {/* The history is a sheet too. It takes the place of this one until it is closed. */}
      {step?.do === "history" ? null : (
        <Sheet open onOpenChange={(open) => !open && onClose()}>
          <SheetContent className="w-[560px] max-w-full max-sm:w-full">
            <div className="flex flex-col gap-1.5 border-line border-b p-6 pr-12">
              <SheetTitle className="font-mono [overflow-wrap:anywhere]">{key}</SheetTitle>
              <SheetDescription suppressHydrationWarning>
                {lastRead
                  ? `Last read ${spokenAge(lastRead.at)} by ${lastRead.by ?? "system"}, in ${lastRead.project} ${lastRead.env}.`
                  : "No app has read it yet."}
              </SheetDescription>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-6">
              <section aria-label="Values" className="flex flex-col gap-1">
                <h3 className="type-th text-foreground-3">Values</h3>
                <ul>
                  {environments.map(({ slug }) => {
                    const at = targets.get(slug);
                    const set = item.values[slug];
                    return set && at ? (
                      <WorkspaceContext.Provider key={slug} value={{ target: at, announce, hideSignal, confirm }}>
                        <ValueRow
                          name={key}
                          env={slug}
                          cell={set}
                          inUse={usedBy.some((u) => u.sharedEnv === slug)}
                          onStep={setStep}
                        />
                      </WorkspaceContext.Provider>
                    ) : (
                      <li
                        key={slug}
                        className="flex min-h-13 items-center gap-3 border-line border-b py-1.5 last:border-b-0"
                      >
                        <span className="w-16 shrink-0 truncate type-body-strong">{slug}</span>
                        <span className="flex-1 type-caption text-foreground-3">Not set</span>
                        <GuardedButton
                          variant="ghost"
                          className="px-2 text-foreground-2"
                          aria-label={`Add a value for ${slug}`}
                          onClick={() => setStep({ do: "add", env: slug })}
                        >
                          Add value
                        </GuardedButton>
                      </li>
                    );
                  })}
                </ul>
              </section>
              <section aria-label="Used by" className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-4 pb-1">
                  <h3 className="type-th text-foreground-3">
                    Used by {projects.length > 0 ? plural(projects.length, "project", "projects") : null}
                  </h3>
                  <GuardedButton variant="secondary" aria-haspopup="dialog" onClick={() => setStep({ do: "link" })}>
                    Link projects
                  </GuardedButton>
                </div>
                {usedBy.length === 0 ? (
                  <p className="type-body text-foreground-2 text-pretty">
                    No project uses it yet. Link the ones that should have it.
                  </p>
                ) : (
                  <ul>
                    {usedBy.map((use) => (
                      <li
                        key={`${use.project}/${use.env}/${use.key}`}
                        className="flex min-h-11 min-w-0 items-center gap-3 border-line py-1.5 border-b last:border-b-0"
                      >
                        <span className="min-w-0 flex-1">
                          <WorkspaceLink
                            href={`/${org}/${use.project}/${use.env}?key=${use.key}`}
                            className="relative type-body text-foreground underline decoration-frame underline-offset-4 hover:decoration-foreground"
                          >
                            {use.project} <span className="text-foreground-3">/</span> {use.env}
                          </WorkspaceLink>
                          {use.key !== key || use.sharedEnv !== use.env ? (
                            <span className="mt-1 block truncate type-caption text-foreground-3">
                              {[
                                use.key === key ? "" : `as ${use.key}`,
                                use.sharedEnv === use.env ? "" : `the ${use.sharedEnv} value`,
                              ]
                                .filter(Boolean)
                                .join(", ")}
                            </span>
                          ) : null}
                        </span>
                        <GuardedButton
                          variant="ghost"
                          className="px-2 text-foreground-2"
                          aria-label={`Unlink in ${use.project} ${use.env}`}
                          onClick={() => setStep({ do: "unlink", use })}
                        >
                          Unlink
                        </GuardedButton>
                      </li>
                    ))}
                  </ul>
                )}
                {prodProjects.length > 1 ? (
                  <p className="pt-3 type-caption text-foreground-3 text-pretty">
                    {prodProjects.length} projects share the prod value. If it leaks,{" "}
                    {prodProjects.length === 2 ? "both" : `all ${prodProjects.length}`} need a new one.
                  </p>
                ) : null}
              </section>
            </div>
            {node}
          </SheetContent>
        </Sheet>
      )}
      {step?.do === "edit" && target && cell ? (
        <EditSecretDialog
          target={target}
          secretKey={key}
          version={cell.version}
          reaches={[...new Set(usedBy.filter((u) => u.sharedEnv === step.env).map((u) => `${u.project}/${u.env}`))]}
          onClose={done}
        />
      ) : null}
      {step?.do === "history" && target && cell ? (
        <VersionsSheet target={target} item={{ key, ...cell }} onClose={done} />
      ) : null}
      {step?.do === "delete" && target && cell ? (
        <DeleteSecretDialog target={target} secretKey={key} version={cell.version} onClose={done} onDeleted={done} />
      ) : null}
      {step?.do === "add" ? (
        <AddSharedDialog
          org={org}
          environments={environments}
          existing={[]}
          only={{ key, env: step.env }}
          onClose={done}
          onAdded={() => {
            done();
            router.refresh();
          }}
        />
      ) : null}
      {step?.do === "link" ? <LinkProjectsDialog org={org} item={item} onClose={done} /> : null}
      {step?.do === "unlink" ? (
        <UnlinkDialog
          target={{ org, project: step.use.project, env: step.use.env }}
          secretKey={step.use.key}
          shared={{ key, env: step.use.sharedEnv }}
          onClose={done}
        />
      ) : null}
    </>
  );
}
