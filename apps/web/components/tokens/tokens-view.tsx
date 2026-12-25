"use client";

import type { TokenCreateResponse, TokenMeta } from "@hush/shared";
import { BellIcon, BellOffIcon, ChevronRightIcon, PlusIcon, TerminalIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { revokeTokenAction, setTokenAlertsAction } from "@/app/(app)/[org]/actions";
import { EmptyState } from "@/components/q/empty-state";
import { Mark } from "@/components/q/mark";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { Pane, PaneScroll } from "@/components/q/pane";
import { PendingLabel } from "@/components/q/pending-label";
import { RelativeTime } from "@/components/q/relative-time";
import { TruncatedText } from "@/components/q/truncated-text";
import { useArrivals } from "@/components/q/use-arrivals";
import { GuardedButton, UNAVAILABLE_TOOLTIP, useActionFailure, useWritesBlocked } from "@/components/q/write-guard";
import { useAccount } from "@/components/shell/account";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate, formatTimestamp, tokenLimit, tokenPrefix, tokenStatus, tokensMadeWith } from "@/lib/format";
import { cn } from "@/lib/utils";
import { apiFlag, CliGuide, type GuideWay } from "./cli-guide";
import { CreateTokenPanel, type ProjectOption } from "./create-token-panel";
import { TokenRevealOnce } from "./token-reveal-once";

type Org = { slug: string; name: string };

const ACCESS = { read: "Read only", write: "Read and write" } as const;

const byCreatedDesc = (a: TokenMeta, b: TokenMeta) => b.createdAt.localeCompare(a.createdAt);
const byRevokedDesc = (a: TokenMeta, b: TokenMeta) => (b.revokedAt ?? "").localeCompare(a.revokedAt ?? "");

function nameId(id: string): string {
  return `token-name-${id}`;
}

function StatusCell({ token }: { token: TokenMeta }) {
  const s = tokenStatus(token);
  if (s.kind === "expired") {
    return (
      <span className="inline-flex items-center gap-2 type-body text-warning-text">
        <Mark kind="hollow-warning" />
        Expired
      </span>
    );
  }
  if (s.kind === "expiring") {
    return (
      <span
        className={`inline-flex items-center gap-2 type-body tabular-nums ${s.soon ? "text-warning-text" : "text-foreground-2"}`}
        title={token.expiresAt ? formatTimestamp(token.expiresAt) : undefined}
        suppressHydrationWarning
      >
        <Mark kind="solid" />
        Expires in {s.in}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 type-body text-foreground-2">
      <Mark kind="solid" />
      Active
    </span>
  );
}

/** Crossed-out bell = off. The tooltip says it in words. */
function AlertsButton({ token, onClick }: { token: TokenMeta; onClick: () => void }) {
  const blocked = useWritesBlocked();
  const Icon = token.alerts ? BellIcon : BellOffIcon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={token.alerts ? "text-foreground-2" : "text-foreground-3"}
          aria-label={`Turn ${token.alerts ? "off" : "on"} alerts for ${token.name}`}
          aria-disabled={blocked || undefined}
          onClick={() => !blocked && onClick()}
        >
          <Icon strokeWidth={1.5} aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {blocked ? UNAVAILABLE_TOOLTIP : token.alerts ? "Email alerts are on" : "Email alerts are off"}
      </TooltipContent>
    </Tooltip>
  );
}

function TokenList({
  tokens,
  arrived,
  onRevoke,
  onAlerts,
}: {
  tokens: TokenMeta[];
  arrived?: ReadonlySet<string>;
  onRevoke?: (token: TokenMeta) => void;
  onAlerts?: (token: TokenMeta) => void;
}) {
  const columns = onAlerts
    ? "sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_7rem]"
    : "sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_4rem]";
  return (
    <Pane>
      <PaneScroll>
        <div
          aria-hidden="true"
          className={cn(
            "sticky top-0 z-10 hidden h-9 items-center gap-4 border-line border-b bg-surface px-pane type-th text-foreground-3 sm:grid",
            columns,
          )}
        >
          <span>Token</span>
          <span>Access</span>
          <span>Status</span>
        </div>
        <ul className="divide-y divide-line">
          {tokens.map((token) => (
            <li
              key={token.id}
              data-arrived={arrived?.has(token.id) || undefined}
              className={cn(
                "grid min-w-0 grid-cols-2 items-start gap-x-4 gap-y-2 px-pane py-3 type-body sm:items-center sm:py-2.5",
                columns,
              )}
            >
              <div
                className={cn(
                  "col-span-2 row-start-1 grid min-w-0 gap-0.5 max-sm:col-start-1 sm:col-span-1 sm:row-auto",
                  onAlerts ? "max-sm:pr-28" : "max-sm:pr-20",
                )}
              >
                <TruncatedText
                  id={nameId(token.id)}
                  tabIndex={-1}
                  text={token.name}
                  className="type-body-strong outline-offset-2"
                />
                <code className="type-mono-sm text-foreground-3">{tokenPrefix(token)}</code>
              </div>
              <div className="grid min-w-0 gap-0.5">
                <span>{ACCESS[token.scope]}</span>
                <TruncatedText
                  text={tokenLimit(token)}
                  className={token.projectSlug ? "type-mono-sm text-foreground-3" : "type-caption text-foreground-3"}
                />
              </div>
              <div className="grid min-w-0 gap-0.5">
                {token.revokedAt ? (
                  <time dateTime={token.revokedAt} suppressHydrationWarning>
                    Revoked {formatDate(token.revokedAt)}
                  </time>
                ) : (
                  <StatusCell token={token} />
                )}
                <span className="type-caption text-foreground-3">
                  {token.lastUsedAt ? (
                    <>
                      Used{" "}
                      <RelativeTime
                        iso={token.lastUsedAt}
                        extra={`${token.lastUsedIp ? `from ${token.lastUsedIp} · ` : ""}Created ${formatTimestamp(token.createdAt)}`}
                      />
                    </>
                  ) : (
                    <>
                      Unused · Created <RelativeTime iso={token.createdAt} />
                    </>
                  )}
                </span>
              </div>
              {onRevoke && (
                <div className="-mr-2 flex items-center justify-self-end max-sm:col-start-2 max-sm:row-start-1">
                  {onAlerts ? <AlertsButton token={token} onClick={() => onAlerts(token)} /> : null}
                  <GuardedButton
                    variant="ghost"
                    className="px-2 text-foreground-2 hover:text-destructive-text"
                    aria-label={`Revoke ${token.name}`}
                    onClick={() => onRevoke(token)}
                  >
                    Revoke
                  </GuardedButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      </PaneScroll>
    </Pane>
  );
}

function RevokedSection({ tokens }: { tokens: TokenMeta[] }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  if (tokens.length === 0) return null;
  return (
    <section className="flex min-h-0 flex-col gap-3">
      <Button
        variant="ghost"
        className="w-fit shrink-0 px-2 text-foreground-3"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRightIcon
          strokeWidth={1.5}
          aria-hidden="true"
          className={cn("motion-safe:transition-transform", open && "rotate-90")}
        />
        Revoked <span className="tabular-nums">({tokens.length})</span>
      </Button>
      <div id={id} hidden={!open} className="q-panel-in min-h-0 flex-col [&:not([hidden])]:flex">
        {open && <TokenList tokens={tokens} />}
      </div>
    </section>
  );
}

/** `/[org]/tokens`: the token list, with creation and one-time copy above it and CLI setup in a sheet. */
export function TokensView({
  org,
  tokens: initial,
  projects,
  apiUrl,
}: {
  apiUrl: string;
  org: Org;
  tokens: TokenMeta[];
  projects: ProjectOption[];
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const blocked = useWritesBlocked();
  const [tokens, setTokens] = React.useState(initial);
  const [step, setStep] = React.useState("install");
  const [way, setWay] = React.useState<GuideWay>("agent");
  const [guideOpen, setGuideOpen] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [created, setCreated] = React.useState<TokenCreateResponse | null>(null);
  const [target, setTarget] = React.useState<TokenMeta | null>(null);
  const [silencing, setSilencing] = React.useState<TokenMeta | null>(null);
  const emailEnabled = useAccount()?.emailEnabled ?? false;
  const [revoking, setRevoking] = React.useState(false);
  const createButtonRef = React.useRef<HTMLButtonElement>(null);
  const guideButtonRef = React.useRef<HTMLButtonElement>(null);
  const listRef = React.useRef<HTMLElement>(null);
  const revokedRef = React.useRef(false);

  const arrived = useArrivals(tokens.map((t) => t.id));

  // Server truth wins after router.refresh().
  React.useEffect(() => setTokens(initial), [initial]);

  const active = tokens.filter((t) => !t.revokedAt).sort(byCreatedDesc);
  const revoked = tokens.filter((t) => t.revokedAt).sort(byRevokedDesc);
  const madeWith = target ? tokensMadeWith(tokens, target.id).filter((t) => !t.revokedAt).length : 0;

  function openCreate() {
    if (blocked || created) return;
    setStep("token");
    setCreating(true);
  }

  function closeCreate() {
    setCreating(false);
    requestAnimationFrame(() => createButtonRef.current?.focus());
  }

  function onCreated(res: TokenCreateResponse) {
    setCreating(false);
    setCreated(res);
    // The only step that uses the token.
    setStep("token");
    setWay("terminal");
    setTokens((list) => [res.meta, ...list.filter((t) => t.id !== res.meta.id)]);
    router.refresh();
  }

  function closeReveal() {
    const id = created?.meta.id;
    setCreated(null);
    requestAnimationFrame(() => {
      const el = id ? document.getElementById(nameId(id)) : null;
      (el ?? createButtonRef.current)?.focus();
    });
  }

  function alertsSet(token: TokenMeta, alerts: boolean) {
    setTokens((list) => list.map((t) => (t.id === token.id ? { ...t, alerts } : t)));
    toast(`Alerts ${alerts ? "on" : "off"} for ${token.name}.`);
    router.refresh();
  }

  /** Turning alerts off asks for proof in a dialog; turning them on does not. */
  async function toggleAlerts(token: TokenMeta) {
    if (token.alerts) return setSilencing(token);
    const res = await setTokenAlertsAction(org.slug, token.id, true).catch(() => null);
    if (!res) fail("network");
    else if (res.ok) alertsSet(token, true);
    else if (!fail(res.error)) toast(`Couldn't turn on alerts for ${token.name}. ${res.error.message}`);
  }

  async function revoke() {
    if (!target || revoking) return;
    setRevoking(true);
    let result: Awaited<ReturnType<typeof revokeTokenAction>>;
    try {
      result = await revokeTokenAction(org.slug, target.id);
    } catch {
      setRevoking(false);
      setTarget(null);
      fail("network");
      return;
    }
    setRevoking(false);
    if (result.ok) {
      const at = new Date().toISOString();
      const t = target;
      revokedRef.current = true;
      if (created?.meta.id === t.id) setCreated(null);
      setTokens((list) => {
        const gone = new Set([t.id, ...tokensMadeWith(list, t.id).map((x) => x.id)]);
        return list.map((x) => (gone.has(x.id) && !x.revokedAt ? { ...x, revokedAt: at } : x));
      });
      setTarget(null);
      toast(`Revoked ${t.name}.`);
      router.refresh();
      return;
    }
    setTarget(null);
    if (fail(result.error)) return;
    toast(
      result.error.status === 404
        ? `${target.name} was already removed.`
        : `Couldn't revoke ${target.name}. Try again.`,
    );
    router.refresh();
  }

  const panel = created ? (
    <TokenRevealOnce created={created} login={`hush login --token${apiFlag(apiUrl)}`} onClose={closeReveal} />
  ) : creating ? (
    <CreateTokenPanel org={org.slug} projects={projects} onCreated={onCreated} onClose={closeCreate} />
  ) : null;

  return (
    <Page fit>
      <PageHeader
        title="API tokens"
        actions={
          <>
            <Button ref={guideButtonRef} variant="secondary" aria-haspopup="dialog" onClick={() => setGuideOpen(true)}>
              <TerminalIcon strokeWidth={1.5} aria-hidden="true" />
              <span className="max-sm:sr-only">Set up a computer</span>
            </Button>
            {active.length > 0 || panel ? (
              <GuardedButton ref={createButtonRef} variant="primary" disabled={panel !== null} onClick={openCreate}>
                <PlusIcon strokeWidth={1.5} aria-hidden="true" />
                <span className="max-sm:sr-only">Create token</span>
              </GuardedButton>
            ) : null}
          </>
        }
      />
      <div className="flex min-h-0 flex-col gap-5">
        {panel}
        {active.length > 0 ? (
          <section
            ref={listRef}
            tabIndex={-1}
            aria-label={`API tokens in ${org.name}`}
            className="flex min-h-0 flex-col outline-offset-2"
          >
            <TokenList
              tokens={active}
              arrived={arrived}
              onRevoke={setTarget}
              onAlerts={emailEnabled ? (t) => void toggleAlerts(t) : undefined}
            />
          </section>
        ) : (
          !panel && (
            <EmptyState
              icon="key"
              title="Nothing is connected"
              body="Run hush login on a computer to connect it. A server or CI needs a token."
              action={
                <GuardedButton ref={createButtonRef} variant="primary" onClick={openCreate}>
                  Create token
                </GuardedButton>
              }
            />
          )
        )}
        <RevokedSection tokens={revoked} />
      </div>
      <CliGuide
        open={guideOpen}
        onOpenChange={setGuideOpen}
        org={org.slug}
        apiUrl={apiUrl}
        step={step}
        onStep={setStep}
        way={way}
        onWay={setWay}
        showingToken={!!created}
        openerRef={guideButtonRef}
      />
      {silencing ? (
        <ProofDialog
          title={`Turn off alerts for ${silencing.name}?`}
          description="You won't get an email when this token is used from a new network or reads many secrets in an hour. Its reads stay in the audit log."
          action="Turn off alerts"
          busy="Turning off…"
          submit={(proof) => setTokenAlertsAction(org.slug, silencing.id, false, proof)}
          onClose={(done) => {
            setSilencing(null);
            if (done) alertsSet(silencing, false);
          }}
        />
      ) : null}
      <AlertDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !revoking) setTarget(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // The revoked row is gone; land on the list instead of a detached trigger.
            if (revokedRef.current) {
              e.preventDefault();
              revokedRef.current = false;
              (listRef.current ?? createButtonRef.current)?.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {target?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Anything using <span className="type-mono-sm">{target ? tokenPrefix(target) : null}</span> stops working
              on its next request.{" "}
              {madeWith > 0
                ? `So does everything using the ${madeWith === 1 ? "token" : `${madeWith} tokens`} made with it. `
                : null}
              This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoking}>Cancel</AlertDialogCancel>
            <Button variant="destructive" aria-busy={revoking} disabled={revoking} onClick={() => void revoke()}>
              <PendingLabel pending={revoking} idle="Revoke token" busy="Revoking…" />
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}
