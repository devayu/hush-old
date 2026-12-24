"use client";

import {
  slugFromVercelName,
  type VercelLinkState,
  type VercelProjectItem,
  type VercelStatusResponse,
} from "@hush/shared";
import { RefreshCwIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import {
  connectVercelAction,
  disconnectVercelAction,
  importVercelAction,
  listVercelProjectsAction,
  setVercelAddNewAction,
  syncVercelAction,
  unlinkVercelAction,
} from "@/app/(app)/[org]/vercel/actions";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { PendingLabel } from "@/components/q/pending-label";
import { RelativeTime } from "@/components/q/relative-time";
import { Skeleton } from "@/components/q/skeleton";
import { TruncatedText } from "@/components/q/truncated-text";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { GuardedButton, useActionFailure, useWritesBlocked } from "@/components/q/write-guard";
import { ProofDialog } from "@/components/shell/proof-dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { ActionResult } from "@/lib/action-result";
import { DeployNote } from "./deploy-note";
import { type HushProject, LinkDialog } from "./link-dialog";
import { SkippedKeys, TARGET_NAMES, TargetStatus, useRefreshWhile } from "./target-state";

type Connection = NonNullable<VercelStatusResponse["connection"]>;
type Linking = { projects: HushProject[]; link: VercelLinkState | null; vercel: VercelProjectItem[] };

const names = (list: string[]) =>
  list.length > 3 ? `${list.slice(0, 3).join(", ")} and ${list.length - 3} more` : list.join(", ");

/** Reports an action that has no form of its own to show an error in. */
function useReport() {
  const fail = useActionFailure();
  return function report<T>(res: ActionResult<T> | null, what: string): res is { ok: true; data: T } {
    if (!res) fail("network");
    else if (!res.ok && !fail(res.error)) toast(`${what} ${res.error.message}`);
    return res?.ok === true;
  };
}

function ConnectionPanel({
  org,
  connection,
  canManage,
  onConnect,
  onDisconnect,
}: {
  org: string;
  connection: Connection;
  canManage: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const id = React.useId();
  const router = useRouter();
  const report = useReport();
  const blocked = useWritesBlocked();
  const [addNew, setAddNew] = React.useState(connection.addNew);
  React.useEffect(() => setAddNew(connection.addNew), [connection.addNew]);

  async function toggle(value: boolean) {
    setAddNew(value);
    const res = await setVercelAddNewAction(org, value).catch(() => null);
    if (report(res, "Couldn't save that.")) router.refresh();
    else setAddNew(!value);
  }

  return (
    <ViewfinderFrame as="section" aria-label="Connection" className="p-0">
      <div className="reading-plate grid gap-4 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid min-w-0 gap-1">
            <TruncatedText text={connection.team} className="type-body-strong" />
            {connection.broken ? (
              <p className="max-w-prose type-body text-pretty text-warning-text">
                Vercel no longer lets hush in. Changes stay in hush until you connect this team again.
              </p>
            ) : (
              <p className="type-caption text-foreground-3">
                Connected <RelativeTime iso={connection.connectedAt} />
              </p>
            )}
          </div>
          {canManage ? (
            <div className="flex flex-wrap items-center gap-4">
              <GuardedButton variant="ghost" className="px-2 text-foreground-2" onClick={onDisconnect}>
                Disconnect
              </GuardedButton>
              {connection.broken ? (
                <GuardedButton variant="primary" onClick={onConnect}>
                  Connect again
                </GuardedButton>
              ) : null}
            </div>
          ) : null}
        </div>
        {connection.broken ? null : (
          <div className="flex items-start gap-3">
            <Checkbox
              id={id}
              className="mt-0.5"
              checked={addNew}
              disabled={!canManage || blocked}
              onCheckedChange={(v) => void toggle(v === true)}
            />
            <div className="grid gap-1">
              <Label htmlFor={id}>Add new Vercel projects to hush</Label>
              <p className="max-w-prose type-caption text-pretty text-foreground-3">
                Each gets a hush project with the same name. prod goes to production and staging to preview.
              </p>
            </div>
          </div>
        )}
      </div>
    </ViewfinderFrame>
  );
}

function LinkedProjects({
  org,
  links,
  paused,
  canManage,
  onEdit,
  onUnlink,
}: {
  org: string;
  links: VercelLinkState[];
  paused: boolean;
  canManage: boolean;
  onEdit: (link: VercelLinkState) => void;
  onUnlink: (link: VercelLinkState) => void;
}) {
  return (
    <ViewfinderFrame className="p-0">
      <ul className="reading-plate divide-y divide-line">
        {links.map((link) => (
          <li
            key={link.project}
            className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-4 gap-y-3 px-4 py-4 type-body sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] sm:px-5"
          >
            <div className="grid min-w-0 gap-1">
              <WorkspaceLink
                href={`/${org}/${link.project}`}
                className="relative w-fit max-w-full truncate type-body-strong hover:underline"
              >
                {link.project}
              </WorkspaceLink>
              <TruncatedText text={`Vercel: ${link.vercelProject.name}`} className="type-caption text-foreground-3" />
            </div>
            <div className="grid min-w-0 gap-2">
              {link.targets.length === 0 ? (
                <p className="text-warning-text">Nothing is sent. Choose an environment again.</p>
              ) : null}
              {link.targets.map((t) => (
                <div key={t.target} className="grid gap-1">
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <span>
                      {TARGET_NAMES[t.target]} from <span className="type-mono-sm">{t.env}</span>
                    </span>
                    <TargetStatus target={t} />
                  </div>
                  <div className="grid gap-1 type-caption text-foreground-3 empty:hidden">
                    <SkippedKeys label="Not sent" skipped={t.skipped} />
                  </div>
                  {t.target === "production" && canManage && !paused ? <DeployNote org={org} link={link} /> : null}
                </div>
              ))}
            </div>
            {canManage ? (
              <div className="-mx-2 flex items-center">
                {paused ? null : (
                  <GuardedButton
                    variant="ghost"
                    className="px-2 text-foreground-2"
                    aria-label={`Edit the link of ${link.project}`}
                    onClick={() => onEdit(link)}
                  >
                    Edit
                  </GuardedButton>
                )}
                <GuardedButton
                  variant="ghost"
                  className="px-2 text-foreground-2 hover:text-destructive-text"
                  aria-label={`Unlink ${link.project}`}
                  onClick={() => onUnlink(link)}
                >
                  Unlink
                </GuardedButton>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </ViewfinderFrame>
  );
}

/** Vercel projects without a link. Each can be linked to a hush project by hand, or get a new one of its own name. */
function OtherProjects({
  others,
  partial,
  projects,
  adding,
  onAdd,
  onLink,
}: {
  others: VercelProjectItem[];
  partial: boolean;
  projects: HushProject[];
  adding: string | null;
  onAdd: (list: VercelProjectItem[], key: string) => void;
  onLink: (projects: HushProject[], vercel: VercelProjectItem) => void;
}) {
  const id = React.useId();
  const twin = (v: VercelProjectItem) => projects.find((p) => p.slug === slugFromVercelName(v.name));
  const fresh = others.filter((v) => !twin(v));
  if (others.length === 0) return null;
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 id={id} className="type-title">
          In Vercel, not linked
        </h2>
        {fresh.length > 1 ? (
          <GuardedButton variant="secondary" disabled={adding !== null} onClick={() => onAdd(fresh, "all")}>
            <PendingLabel pending={adding === "all"} idle={`Add all ${fresh.length}`} busy="Adding…" />
          </GuardedButton>
        ) : null}
      </div>
      <ViewfinderFrame className="p-0">
        <ul className="reading-plate divide-y divide-line">
          {others.map((v) => {
            const same = twin(v);
            return (
              <li key={v.id} className="flex min-w-0 items-center justify-between gap-4 px-4 py-2 type-body sm:px-5">
                <TruncatedText text={v.name} />
                {same ? (
                  <GuardedButton variant="ghost" className="px-2" onClick={() => onLink([same], v)}>
                    Link to {same.slug.length > 24 ? "its twin" : same.slug}
                  </GuardedButton>
                ) : (
                  <div className="flex shrink-0 items-center">
                    {projects.length > 0 ? (
                      <GuardedButton
                        variant="ghost"
                        className="px-2 text-foreground-2"
                        aria-label={`Link ${v.name} to a hush project`}
                        disabled={adding !== null}
                        onClick={() => onLink(projects, v)}
                      >
                        Link
                      </GuardedButton>
                    ) : null}
                    <GuardedButton
                      variant="ghost"
                      className="px-2"
                      aria-label={`Add ${v.name} to hush`}
                      disabled={adding !== null}
                      onClick={() => onAdd([v], v.id)}
                    >
                      <PendingLabel pending={adding === v.id} idle="Add to hush" busy="Adding…" />
                    </GuardedButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </ViewfinderFrame>
      {partial ? (
        <p className="type-caption text-foreground-3">
          Your team has more projects than hush lists here. New ones are still added by themselves.
        </p>
      ) : null}
    </section>
  );
}

/** `/[org]/vercel`: connect a Vercel team, see what is sent where, and link projects. */
export function VercelView({
  org,
  canManage,
  status,
  projects,
  openLink,
}: {
  org: string;
  canManage: boolean;
  status: VercelStatusResponse;
  projects: HushProject[];
  openLink: string | null;
}) {
  const router = useRouter();
  const report = useReport();
  const { connection, links } = status;
  const live = connection !== null && !connection.broken;
  const [connecting, setConnecting] = React.useState(false);
  const [asking, setAsking] = React.useState<{ kind: "disconnect" } | { kind: "unlink"; project: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [adding, setAdding] = React.useState<string | null>(null);
  const [linking, setLinking] = React.useState<Linking | null>(null);
  const [vercel, setVercel] = React.useState<{ projects: VercelProjectItem[]; partial: boolean } | string | null>(null);
  const wanted = React.useRef(openLink);
  useRefreshWhile(live && links.some((l) => l.targets.some((t) => t.status === "pending")));

  const loadProjects = React.useCallback(async () => {
    setVercel(null);
    const res = await listVercelProjectsAction(org).catch(() => null);
    setVercel(res?.ok ? res.data : (res?.error.message ?? "hush didn't answer."));
  }, [org]);
  React.useEffect(() => {
    if (live && canManage) void loadProjects();
  }, [live, canManage, loadProjects]);

  const linkedIds = new Set(links.map((l) => l.vercelProject.id));
  const others = typeof vercel === "object" && vercel ? vercel.projects.filter((v) => !linkedIds.has(v.id)) : [];
  const unlinked = projects.filter((p) => !links.some((l) => l.project === p.slug));

  // `?link=shop` from a project's page. It opens once, when the list from Vercel is here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the arrival of the list matters
  React.useEffect(() => {
    if (!wanted.current || typeof vercel !== "object" || !vercel) return;
    const project = unlinked.find((p) => p.slug === wanted.current);
    wanted.current = null;
    router.replace(`/${org}/vercel`, { scroll: false });
    if (project && others.length > 0) setLinking({ projects: [project], link: null, vercel: others });
    else if (project) toast("Every project in Vercel is already linked. Create one there first.");
  }, [vercel]);

  async function add(list: VercelProjectItem[], key: string) {
    if (adding) return;
    setAdding(key);
    const res = await importVercelAction(
      org,
      list.map((v) => v.id),
    ).catch(() => null);
    setAdding(null);
    if (report(res, "Couldn't add everything.")) {
      const { added, taken } = res.data;
      if (added.length > 0) toast(`Added ${names(added)}.`);
      if (taken.length > 0) toast(`hush can't use the name ${names(taken)}. Create a project yourself and link it.`);
    }
    router.refresh();
  }

  async function sync() {
    if (syncing) return;
    setSyncing(true);
    const res = await syncVercelAction(org).catch(() => null);
    setSyncing(false);
    if (report(res, "Couldn't start.")) {
      toast("Sending every linked project again.");
      router.refresh();
    }
  }

  async function confirmAsked() {
    if (!asking || busy) return;
    setBusy(true);
    const res = await (asking.kind === "disconnect"
      ? disconnectVercelAction(org)
      : unlinkVercelAction(org, asking.project)
    ).catch(() => null);
    setBusy(false);
    setAsking(null);
    if (report(res, "Nothing was changed."))
      toast(asking.kind === "disconnect" ? "Disconnected Vercel." : `Unlinked ${asking.project}.`);
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Vercel"
        actions={
          live && canManage && links.length > 0 ? (
            <GuardedButton variant="secondary" disabled={syncing} aria-busy={syncing} onClick={() => void sync()}>
              <RefreshCwIcon strokeWidth={1.5} aria-hidden="true" />
              Send everything again
            </GuardedButton>
          ) : null
        }
      />
      {!connection ? (
        <EmptyState
          icon="folder"
          title="Send secrets to Vercel"
          body="Connect once. When a secret changes in hush, it goes to Vercel by itself, and each new Vercel project gets a hush project. No tokens to create."
          action={
            canManage ? (
              <GuardedButton variant="primary" onClick={() => setConnecting(true)}>
                Connect Vercel
              </GuardedButton>
            ) : null
          }
          caption={
            canManage
              ? "On Vercel, choose All Projects, so hush also hears about new ones."
              : "Only an owner or admin can connect Vercel."
          }
        />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
          <ConnectionPanel
            org={org}
            connection={connection}
            canManage={canManage}
            onConnect={() => setConnecting(true)}
            onDisconnect={() => setAsking({ kind: "disconnect" })}
          />
          <section aria-label="Linked projects" className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <h2 className="type-title">Linked projects</h2>
            {links.length > 0 ? (
              <LinkedProjects
                org={org}
                links={links}
                paused={connection.broken}
                canManage={canManage}
                onEdit={(link) => {
                  const project = projects.find((p) => p.slug === link.project);
                  if (project) setLinking({ projects: [project], link, vercel: [link.vercelProject] });
                }}
                onUnlink={(link) => setAsking({ kind: "unlink", project: link.project })}
              />
            ) : (
              <p className="type-body text-foreground-2">None yet. Add one from Vercel below.</p>
            )}
            <p className="max-w-prose type-caption text-pretty text-foreground-3">
              A site uses a new value from its next deploy. When production is behind, you can redeploy it here.
              Previews get new values with your next push. A key you delete in hush is removed from Vercel too, if hush
              put it there.
            </p>
          </section>
          {live && canManage ? (
            vercel === null ? (
              <div role="status" className="grid gap-3">
                <span className="sr-only">Loading projects from Vercel</span>
                <Skeleton className="w-44" />
                <Skeleton className="h-28" />
              </div>
            ) : typeof vercel === "string" ? (
              <div className="flex flex-wrap items-center gap-4 type-body">
                <p role="alert" className="text-pretty text-warning-text">
                  Couldn&apos;t list your Vercel projects. {vercel}
                </p>
                <Button variant="secondary" onClick={() => void loadProjects()}>
                  Try again
                </Button>
              </div>
            ) : (
              <OtherProjects
                others={others}
                partial={vercel.partial}
                projects={unlinked}
                adding={adding}
                onAdd={(list, key) => void add(list, key)}
                onLink={(list, v) => setLinking({ projects: list, link: null, vercel: [v] })}
              />
            )
          ) : null}
        </div>
      )}

      {connecting ? (
        <ProofDialog
          title="Connect Vercel"
          description="hush will send the secrets of linked projects to the Vercel team you choose next. Nothing is sent until a project is linked."
          action="Continue to Vercel"
          busy="Opening Vercel…"
          submit={async (proof) => {
            const res = await connectVercelAction(org, proof);
            if (!res.ok) return res;
            window.location.assign(res.data.url);
            return { ok: true, data: null };
          }}
          onClose={() => setConnecting(false)}
        />
      ) : null}
      {linking ? (
        <LinkDialog
          org={org}
          {...linking}
          onClose={(saved) => {
            setLinking(null);
            if (!saved) return;
            toast(`Linked ${saved.project} to ${saved.vercelProject.name}.`);
            router.refresh();
          }}
        />
      ) : null}
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && !busy && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="[overflow-wrap:anywhere]">
              {asking?.kind === "unlink" ? `Unlink ${asking.project}?` : "Disconnect Vercel?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking?.kind === "unlink"
                ? "Changes to its secrets stay in hush. Variables already in Vercel stay there, so your site keeps working."
                : "hush forgets every link and stops sending changes. Variables already in Vercel stay there. If you also remove hush on vercel.com, Vercel may delete the variables hush added."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <Button variant="destructive" aria-busy={busy} disabled={busy} onClick={() => void confirmAsked()}>
              <PendingLabel
                pending={busy}
                idle={asking?.kind === "unlink" ? "Unlink" : "Disconnect"}
                busy={asking?.kind === "unlink" ? "Unlinking…" : "Disconnecting…"}
              />
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
