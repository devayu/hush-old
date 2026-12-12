"use client";

import type { TokenCreateResponse, TokenMeta } from "@hush/shared";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon, TerminalIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { revokeTokenAction } from "@/app/(app)/[org]/actions";
import { EmptyState } from "@/components/q/empty-state";
import { Mark } from "@/components/q/mark";
import { PageHeader } from "@/components/q/page-header";
import { PendingLabel } from "@/components/q/pending-label";
import { RelativeTime } from "@/components/q/relative-time";
import { TruncatedText } from "@/components/q/truncated-text";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { GuardedButton, useActionFailure, useWritesBlocked } from "@/components/q/write-guard";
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
import { formatDate, formatTimestamp, tokenLimit, tokenPrefix, tokenStatus } from "@/lib/format";
import { CliGuide } from "./cli-guide";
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
        Expires in {s.days} {s.days === 1 ? "day" : "days"}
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

function TokenList({ tokens, onRevoke }: { tokens: TokenMeta[]; onRevoke?: (token: TokenMeta) => void }) {
  return (
    <ViewfinderFrame className="p-0">
      <div className="reading-plate">
        <div
          aria-hidden="true"
          className="hidden grid-cols-[1.2fr_1fr_1fr_4rem] gap-4 bg-chrome px-5 py-3 type-label text-foreground-3 sm:grid"
        >
          <span>Token</span>
          <span>Access</span>
          <span>Status</span>
        </div>
        <ul className="divide-y divide-line">
          {tokens.map((token) => (
            <li
              key={token.id}
              className="grid min-w-0 grid-cols-2 items-start gap-x-4 gap-y-3 px-4 py-4 type-body sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_4rem] sm:items-center sm:px-5"
            >
              <div className="col-span-2 row-start-1 grid min-w-0 gap-1 max-sm:col-start-1 max-sm:pr-20 sm:col-span-1 sm:row-auto">
                <TruncatedText
                  id={nameId(token.id)}
                  tabIndex={-1}
                  text={token.name}
                  className="type-body-strong outline-offset-2"
                />
                <code className="type-mono-sm text-foreground-3">{tokenPrefix(token)}</code>
              </div>
              <div className="grid min-w-0 gap-1">
                <span>{ACCESS[token.scope]}</span>
                <TruncatedText
                  text={tokenLimit(token)}
                  className={token.projectSlug ? "type-mono-sm text-foreground-3" : "type-caption text-foreground-3"}
                />
              </div>
              <div className="grid min-w-0 gap-1">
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
                <GuardedButton
                  variant="ghost"
                  className="-mr-2 justify-self-end px-2 text-foreground-2 hover:text-destructive-text max-sm:col-start-2 max-sm:row-start-1"
                  aria-label={`Revoke ${token.name}`}
                  onClick={() => onRevoke(token)}
                >
                  Revoke
                </GuardedButton>
              )}
            </li>
          ))}
        </ul>
      </div>
    </ViewfinderFrame>
  );
}

function RevokedSection({ tokens }: { tokens: TokenMeta[] }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  if (tokens.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <Button
        variant="ghost"
        className="w-fit px-2 text-foreground-3"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDownIcon strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <ChevronRightIcon strokeWidth={1.5} aria-hidden="true" />
        )}
        Revoked <span className="tabular-nums">({tokens.length})</span>
      </Button>
      <div id={id} hidden={!open}>
        {open && <TokenList tokens={tokens} />}
      </div>
    </section>
  );
}

/** `/[org]/tokens`: inline creation, one-time copy, token list and CLI setup. */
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
  const [guideTarget, setGuideTarget] = React.useState<TokenMeta | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [created, setCreated] = React.useState<TokenCreateResponse | null>(null);
  const [target, setTarget] = React.useState<TokenMeta | null>(null);
  const [revoking, setRevoking] = React.useState(false);
  const createButtonRef = React.useRef<HTMLButtonElement>(null);
  const listRef = React.useRef<HTMLElement>(null);
  const revokedRef = React.useRef(false);

  // Server truth wins after router.refresh().
  React.useEffect(() => setTokens(initial), [initial]);

  const active = tokens.filter((t) => !t.revokedAt).sort(byCreatedDesc);
  const revoked = tokens.filter((t) => t.revokedAt).sort(byRevokedDesc);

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
    setGuideTarget(res.meta);
    setStep("login");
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
      if (guideTarget?.id === t.id) {
        setGuideTarget(null);
        setStep("token");
      }
      setTokens((list) => list.map((x) => (x.id === t.id ? { ...x, revokedAt: at } : x)));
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
    <TokenRevealOnce created={created} onClose={closeReveal} />
  ) : creating ? (
    <CreateTokenPanel org={org.slug} projects={projects} onCreated={onCreated} onClose={closeCreate} />
  ) : null;

  return (
    <div className="grid min-w-0 items-start gap-10 xl:grid-cols-[minmax(0,1fr)_minmax(390px,35%)] xl:gap-12">
      <div className="min-w-0">
        <PageHeader
          title="API tokens"
          actions={
            !panel &&
            active.length > 0 && (
              <GuardedButton ref={createButtonRef} variant="primary" onClick={openCreate}>
                <PlusIcon strokeWidth={1.5} aria-hidden="true" />
                Create token
              </GuardedButton>
            )
          }
        />
        <a
          href="#how-to-use"
          className="mb-5 inline-flex items-center gap-2 type-body-strong text-accent-text hover:underline xl:hidden"
        >
          <TerminalIcon className="size-4" aria-hidden="true" />
          How to use the CLI
        </a>
        <div className="flex flex-col gap-6">
          {panel}
          {active.length > 0 ? (
            <section ref={listRef} tabIndex={-1} aria-label={`API tokens in ${org.name}`} className="outline-offset-2">
              <TokenList tokens={active} onRevoke={setTarget} />
            </section>
          ) : (
            !panel && (
              <EmptyState
                icon="key"
                title="No API tokens"
                body="Create a token to give your CLI or deployment access to secrets."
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
      </div>
      <CliGuide
        org={org.slug}
        apiUrl={apiUrl}
        target={guideTarget}
        step={step}
        onStep={setStep}
        showingToken={!!created}
      />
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
              on its next request. This can&apos;t be undone.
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
    </div>
  );
}
