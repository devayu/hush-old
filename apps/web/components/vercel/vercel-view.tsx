"use client";

import {
  slugFromVercelName,
  type VercelLinkState,
  type VercelProjectItem,
  type VercelStatusResponse,
  type VercelTargetState,
} from "@hush/shared";
import { ChevronDownIcon, MoreHorizontalIcon } from "lucide-react";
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
import { Mark } from "@/components/q/mark";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { Pane, PaneBar, PaneFoot, PaneScroll } from "@/components/q/pane";
import { PendingLabel } from "@/components/q/pending-label";
import { RelativeTime } from "@/components/q/relative-time";
import { SearchField } from "@/components/q/search-field";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import type { ActionResult } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import { DeployNote } from "./deploy-note";
import { type HushProject, LinkDialog } from "./link-dialog";
import { SkippedKeys, TARGET_NAMES, TargetStatus, useRefreshWhile } from "./target-state";

type Connection = NonNullable<VercelStatusResponse["connection"]>;
type Linking = {
  projects: HushProject[];
  link: VercelLinkState | null;
  vercel: VercelProjectItem[];
  opener: HTMLElement | null;
};
type Asking = ({ kind: "disconnect" } | { kind: "unlink"; project: string }) & { opener: HTMLElement | null };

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

/** What hush does with a Vercel project that is made later. */
function AddNew({ org, connection }: { org: string; connection: Connection }) {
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
    <div className="flex items-start gap-3 py-1">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={addNew}
        disabled={blocked}
        aria-describedby={`${id}-note`}
        onCheckedChange={(v) => void toggle(v === true)}
      />
      <div className="grid gap-0.5">
        <Label htmlFor={id} className="type-body text-foreground">
          Add new projects automatically
        </Label>
        <p id={`${id}-note`} className="type-caption text-pretty text-foreground-3">
          prod goes to production, staging to preview.
        </p>
      </div>
    </div>
  );
}

function Target({
  org,
  link,
  target,
  canRedeploy,
}: {
  org: string;
  link: VercelLinkState;
  target: VercelTargetState;
  canRedeploy: boolean;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const left = target.status === "ok" ? target.skipped.length : 0;
  return (
    <div className="grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1">
      <span className="text-foreground-3">{TARGET_NAMES[target.target]}</span>
      <div className="grid min-w-0 gap-2">
        <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-4">
          <span className="min-w-14 type-mono">{target.env}</span>
          {left > 0 ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={id}
              onClick={() => setOpen(!open)}
              className="relative inline-flex min-h-6 items-center gap-2 text-warning-text underline-offset-4 after:absolute after:-inset-2 hover:underline"
            >
              <Mark kind="hollow-warning" />
              {left === 1 ? "1 key not sent" : `${left} keys not sent`}
              <ChevronDownIcon
                aria-hidden="true"
                strokeWidth={1.5}
                className={cn("size-4 motion-safe:transition-transform", open && "rotate-180")}
              />
            </button>
          ) : (
            <TargetStatus target={target} />
          )}
        </div>
        <div id={id} hidden={!open || left === 0} className="q-panel-in grid gap-3 pb-1 [&[hidden]]:hidden">
          <SkippedKeys skipped={target.skipped} />
        </div>
        {target.target === "production" && canRedeploy ? <DeployNote org={org} link={link} /> : null}
      </div>
    </div>
  );
}

function LinkedProject({
  org,
  link,
  paused,
  canManage,
  onEdit,
  onUnlink,
}: {
  org: string;
  link: VercelLinkState;
  paused: boolean;
  canManage: boolean;
  onEdit: (link: VercelLinkState, opener: HTMLElement | null) => void;
  onUnlink: (link: VercelLinkState, opener: HTMLElement | null) => void;
}) {
  const more = React.useRef<HTMLButtonElement>(null);
  const blocked = useWritesBlocked();
  return (
    <li className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-3 px-pane py-4 pr-14 type-body xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
      <div className="grid min-w-0 gap-0.5">
        <WorkspaceLink
          href={`/${org}/${link.project}`}
          className="relative w-fit max-w-full truncate type-title hover:underline"
        >
          {link.project}
        </WorkspaceLink>
        {link.vercelProject.name === link.project ? null : (
          <TruncatedText text={`${link.vercelProject.name} in Vercel`} className="type-caption text-foreground-3" />
        )}
      </div>
      <div className="grid min-w-0 gap-2">
        {link.targets.length === 0 ? (
          <p className="text-warning-text">Nothing is sent. Choose an environment again.</p>
        ) : null}
        {link.targets.map((t) => (
          <Target key={t.target} org={org} link={link} target={t} canRedeploy={canManage && !paused} />
        ))}
      </div>
      {canManage ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={more}
              variant="ghost"
              size="icon"
              className="absolute top-3 right-2 text-foreground-2 max-sm:top-1.5"
              aria-label={`More actions for ${link.project}`}
            >
              <MoreHorizontalIcon strokeWidth={1.5} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {paused ? null : (
              <DropdownMenuItem disabled={blocked} onSelect={() => onEdit(link, more.current)}>
                Edit link
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" disabled={blocked} onSelect={() => onUnlink(link, more.current)}>
              Unlink
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}

/** Longer lists get a search field. */
const MANY = 8;

type VercelList = { projects: VercelProjectItem[]; partial: boolean };
/** What Vercel answered last, for as long as this tab is open. Coming back shows it at once, and asks again. */
const lastLists = new Map<string, VercelList>();

type OnLink = (projects: HushProject[], vercel: VercelProjectItem, opener: HTMLElement | null) => void;

/** One button for each project: it goes to a hush project that is there, or to a new one of its own name. */
function OtherProject({
  item,
  twin,
  projects,
  adding,
  onAdd,
  onLink,
}: {
  item: VercelProjectItem;
  /** A hush project of the same name. */
  twin?: HushProject;
  projects: HushProject[];
  adding: string | null;
  onAdd: () => void;
  onLink: OnLink;
}) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const blocked = useWritesBlocked();
  const button = "px-2 text-foreground-2 hover:text-foreground";
  return (
    <li className="flex min-h-row min-w-0 items-center justify-between gap-4 pr-2 pl-pane type-body max-sm:min-h-12">
      <TruncatedText text={item.name} />
      {twin || projects.length === 0 ? (
        <GuardedButton
          ref={ref}
          variant="ghost"
          className={button}
          aria-label={twin ? `Link ${item.name} to ${twin.slug}` : `Add ${item.name} to hush`}
          disabled={adding !== null}
          onClick={() => (twin ? onLink([twin], item, ref.current) : onAdd())}
        >
          <PendingLabel pending={adding === item.id} idle="Link" busy="Adding…" />
        </GuardedButton>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <GuardedButton
              ref={ref}
              variant="ghost"
              className={button}
              aria-label={`Link ${item.name}`}
              disabled={adding !== null}
            >
              <PendingLabel pending={adding === item.id} idle="Link" busy="Adding…" />
            </GuardedButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={blocked} onSelect={onAdd}>
              To a new hush project
            </DropdownMenuItem>
            <DropdownMenuItem disabled={blocked} onSelect={() => onLink(projects, item, ref.current)}>
              To one you have…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

/** Vercel projects without a link, and what happens to new ones. */
function OtherProjects({
  org,
  connection,
  list,
  linked,
  projects,
  adding,
  onAdd,
  onLink,
  onRetry,
}: {
  org: string;
  connection: Connection;
  /** `null` while it loads, or why it could not. */
  list: VercelList | string | null;
  linked: Set<string>;
  projects: HushProject[];
  adding: string | null;
  onAdd: (list: VercelProjectItem[], key: string) => void;
  onLink: OnLink;
  onRetry: () => void;
}) {
  const id = React.useId();
  const [query, setQuery] = React.useState("");
  const [waited] = React.useState(list === null);
  const twin = (v: VercelProjectItem) => projects.find((p) => p.slug === slugFromVercelName(v.name));
  const loaded = typeof list === "object" ? list : null;
  const others = loaded?.projects.filter((v) => !linked.has(v.id)) ?? [];
  const fresh = others.filter((v) => !twin(v));
  const shown = others.filter((v) => v.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section aria-labelledby={id} className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex min-h-8 shrink-0 items-center justify-between gap-4">
        <h2 id={id} className="flex items-center gap-2 type-title">
          Not linked{" "}
          {loaded ? <span className="type-label tabular-nums text-foreground-3">{others.length}</span> : null}
        </h2>
        {fresh.length > 1 ? (
          <GuardedButton
            variant="ghost"
            className="-mr-2 px-2 text-accent-text"
            disabled={adding !== null}
            onClick={() => onAdd(fresh, "all")}
          >
            <PendingLabel pending={adding === "all"} idle={`Add all ${fresh.length} to hush`} busy="Adding…" />
          </GuardedButton>
        ) : null}
      </div>
      <Pane>
        {others.length > MANY ? (
          <PaneBar className="border-line border-b">
            <SearchField label="Find in Vercel" value={query} onChange={setQuery} className="w-full sm:[&_input]:h-8" />
          </PaneBar>
        ) : null}
        <PaneScroll>
          {list === null ? (
            // Vercel never answers at once, so these show without a delay, in the shape of the rows.
            <div role="status" className="divide-y divide-line">
              <span className="sr-only">Loading projects from Vercel</span>
              {["w-36", "w-24", "w-32", "w-20", "w-28"].map((width) => (
                <div key={width} className="flex min-h-row items-center justify-between gap-4 px-pane max-sm:min-h-12">
                  <Skeleton className={width} />
                  <Skeleton className="w-8" />
                </div>
              ))}
            </div>
          ) : typeof list === "string" ? (
            <div className="flex flex-col items-start gap-3 px-pane py-3 type-body">
              <p role="alert" className="text-pretty text-warning-text">
                Couldn&apos;t list your Vercel projects. {list}
              </p>
              <Button variant="secondary" onClick={onRetry}>
                Try again
              </Button>
            </div>
          ) : shown.length === 0 ? (
            <p role="status" className="px-pane py-3 type-body text-foreground-2 [overflow-wrap:anywhere]">
              {others.length === 0
                ? "Every project in Vercel is linked."
                : `No Vercel project matches “${query.trim()}”.`}
            </p>
          ) : null}
          <ul className={cn("divide-y divide-line", waited && loaded && "q-panel-in")}>
            {shown.map((v) => (
              <OtherProject
                key={v.id}
                item={v}
                twin={twin(v)}
                projects={projects}
                adding={adding}
                onAdd={() => onAdd([v], v.id)}
                onLink={onLink}
              />
            ))}
          </ul>
        </PaneScroll>
        <PaneFoot>
          <AddNew org={org} connection={connection} />
          {loaded?.partial ? <p>Your team has more projects than hush lists here.</p> : null}
        </PaneFoot>
      </Pane>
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
  const blocked = useWritesBlocked();
  const moreRef = React.useRef<HTMLButtonElement>(null);
  const { connection, links } = status;
  const live = connection !== null && !connection.broken;
  const [connecting, setConnecting] = React.useState(false);
  const [asking, setAsking] = React.useState<Asking | null>(null);
  const askedBy = React.useRef<HTMLElement | null>(null);
  if (asking) askedBy.current = asking.opener;
  const [busy, setBusy] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [adding, setAdding] = React.useState<string | null>(null);
  const [linking, setLinking] = React.useState<Linking | null>(null);
  const listKey = `${org} ${connection?.connectedAt}`;
  // A link that was asked for needs the list as it is now.
  const [vercel, setVercel] = React.useState<VercelList | string | null>(
    () => (openLink ? null : lastLists.get(listKey)) ?? null,
  );
  const wanted = React.useRef(openLink);
  useRefreshWhile(live && links.some((l) => l.targets.some((t) => t.status === "pending")));

  const loadProjects = React.useCallback(async () => {
    setVercel((now) => (typeof now === "string" ? null : now));
    const res = await listVercelProjectsAction(org).catch(() => null);
    if (res?.ok) lastLists.set(listKey, res.data);
    const why = res && !res.ok ? res.error.message : "hush didn't answer.";
    // A list from before is still of use when Vercel doesn't answer.
    setVercel((now) => (res?.ok ? res.data : typeof now === "object" && now ? now : why));
  }, [org, listKey]);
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
    if (project && others.length > 0) setLinking({ projects: [project], link: null, vercel: others, opener: null });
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
    <Page fit>
      <PageHeader
        title="Vercel"
        status={
          connection ? (
            <p className="flex min-w-0 items-center gap-x-2 type-body text-foreground-3">
              <TruncatedText text={connection.team} className="text-foreground-2" />
              {connection.broken ? null : (
                <span className="shrink-0">
                  connected <RelativeTime iso={connection.connectedAt} />
                </span>
              )}
            </p>
          ) : null
        }
        actions={
          connection && canManage ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={moreRef} variant="secondary" size="icon" aria-label="More actions for Vercel">
                  <MoreHorizontalIcon strokeWidth={1.5} aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {live && links.length > 0 ? (
                  <>
                    <DropdownMenuItem disabled={blocked || syncing} onSelect={() => void sync()}>
                      Send everything again
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuItem
                  variant="destructive"
                  disabled={blocked}
                  onSelect={() => setAsking({ kind: "disconnect", opener: moreRef.current })}
                >
                  Disconnect
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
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
        <div className="flex min-h-0 flex-col gap-6">
          {connection.broken ? (
            <ViewfinderFrame
              as="section"
              aria-label="Connection"
              className="flex shrink-0 flex-wrap items-center justify-between gap-x-8 gap-y-3 px-pane py-3"
            >
              <p className="max-w-prose type-body text-pretty text-warning-text">
                hush stopped sending to Vercel, because Vercel no longer lets it in or your password was reset. Changes
                stay in hush until you connect this team again.
              </p>
              {canManage ? (
                <GuardedButton variant="primary" onClick={() => setConnecting(true)}>
                  Connect again
                </GuardedButton>
              ) : null}
            </ViewfinderFrame>
          ) : null}
          <div
            className={cn(
              "grid min-h-0 grid-cols-[minmax(0,1fr)] gap-8",
              live &&
                canManage &&
                "lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)] lg:gap-10 fit:grid-rows-[minmax(0,1fr)]",
            )}
          >
            <section aria-labelledby="linked-title" className="flex min-h-0 min-w-0 flex-col gap-3">
              <h2 id="linked-title" className="flex min-h-8 shrink-0 items-center gap-2 type-title">
                Linked <span className="type-label tabular-nums text-foreground-3">{links.length}</span>
              </h2>
              {links.length > 0 ? (
                <Pane>
                  <PaneScroll>
                    <ul className="divide-y divide-line">
                      {links.map((link) => (
                        <LinkedProject
                          key={link.project}
                          org={org}
                          link={link}
                          paused={connection.broken}
                          canManage={canManage}
                          onEdit={(link, opener) => {
                            const project = projects.find((p) => p.slug === link.project);
                            if (project)
                              setLinking({ projects: [project], link, vercel: [link.vercelProject], opener });
                          }}
                          onUnlink={(link, opener) => setAsking({ kind: "unlink", project: link.project, opener })}
                        />
                      ))}
                    </ul>
                  </PaneScroll>
                  <PaneFoot>A site gets new values with its next deploy.</PaneFoot>
                </Pane>
              ) : (
                <p className="type-body text-foreground-2">None yet. Link a project from Vercel.</p>
              )}
            </section>
            {live && canManage ? (
              <OtherProjects
                org={org}
                connection={connection}
                list={vercel}
                linked={linkedIds}
                projects={unlinked}
                adding={adding}
                onAdd={(list, key) => void add(list, key)}
                onLink={(list, v, opener) => setLinking({ projects: list, link: null, vercel: [v], opener })}
                onRetry={() => void loadProjects()}
              />
            ) : null}
          </div>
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
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            (askedBy.current?.isConnected ? askedBy.current : document.getElementById("content"))?.focus();
          }}
        >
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
    </Page>
  );
}
