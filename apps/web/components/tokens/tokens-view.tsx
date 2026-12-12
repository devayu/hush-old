"use client";

import type { TokenCreateResponse, TokenMeta } from "@hush/shared";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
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
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatTimestamp, tokenLimit, tokenPrefix, tokenStatus } from "@/lib/format";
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

function TokenRow({ token, onRevoke }: { token: TokenMeta; onRevoke: (t: TokenMeta) => void }) {
  return (
    <TableRow className="draft-row">
      <TableCell>
        <TruncatedText
          id={nameId(token.id)}
          tabIndex={-1}
          text={token.name}
          className="max-w-56 type-body-strong text-foreground outline-offset-2"
        />
      </TableCell>
      <TableCell className="type-mono-sm whitespace-nowrap text-foreground-2 max-md:hidden">
        {tokenPrefix(token)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-foreground-2">{ACCESS[token.scope]}</TableCell>
      <TableCell className="max-w-48 truncate type-mono-sm text-foreground-2">
        {token.projectSlug ? tokenLimit(token) : <span className="type-body">All projects</span>}
      </TableCell>
      <TableCell className="whitespace-nowrap max-md:hidden">
        {token.lastUsedAt ? (
          <RelativeTime iso={token.lastUsedAt} extra={token.lastUsedIp ? `from ${token.lastUsedIp}` : undefined} />
        ) : (
          <span className="type-caption text-foreground-3">Never</span>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap max-md:hidden">
        <RelativeTime iso={token.createdAt} />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <StatusCell token={token} />
      </TableCell>
      <TableCell className="w-24 px-2 text-right">
        <GuardedButton variant="destructive-ghost" aria-label={`Revoke ${token.name}`} onClick={() => onRevoke(token)}>
          Revoke
        </GuardedButton>
      </TableCell>
    </TableRow>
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
      {open ? (
        <ViewfinderFrame id={id} className="q-panel-in">
          <div className="reading-plate overflow-x-auto text-foreground-3">
            <Table>
              <TableCaption>Revoked API tokens</TableCaption>
              <TableHeader>
                <TableRow className="bg-chrome hover:bg-chrome max-sm:h-10">
                  <TableHead scope="col">Name</TableHead>
                  <TableHead scope="col" className="max-md:hidden">
                    Token
                  </TableHead>
                  <TableHead scope="col">Access</TableHead>
                  <TableHead scope="col">Limited to</TableHead>
                  <TableHead scope="col">Revoked</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokens.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>
                      <TruncatedText text={t.name} className="max-w-56 type-body-strong" />
                    </TableCell>
                    <TableCell className="type-mono-sm whitespace-nowrap max-md:hidden">{tokenPrefix(t)}</TableCell>
                    <TableCell className="whitespace-nowrap">{ACCESS[t.scope]}</TableCell>
                    <TableCell className="max-w-48 truncate type-mono-sm">{tokenLimit(t)}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {t.revokedAt ? (
                        <time dateTime={t.revokedAt} suppressHydrationWarning>
                          Revoked {formatDate(t.revokedAt)}
                        </time>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </ViewfinderFrame>
      ) : null}
    </section>
  );
}

/** `/[org]/tokens`: inline create, reveal-once, active table, revoked disclosure. */
export function TokensView({
  org,
  tokens: initial,
  projects,
}: {
  org: Org;
  tokens: TokenMeta[];
  projects: ProjectOption[];
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const blocked = useWritesBlocked();
  const [tokens, setTokens] = React.useState(initial);
  const [creating, setCreating] = React.useState(false);
  const [created, setCreated] = React.useState<TokenCreateResponse | null>(null);
  const [target, setTarget] = React.useState<TokenMeta | null>(null);
  const [revoking, setRevoking] = React.useState(false);
  const createButtonRef = React.useRef<HTMLButtonElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const tableRef = React.useRef<HTMLElement>(null);
  const revokedRef = React.useRef(false);

  // Server truth wins after router.refresh().
  React.useEffect(() => setTokens(initial), [initial]);

  const active = tokens.filter((t) => !t.revokedAt).sort(byCreatedDesc);
  const revoked = tokens.filter((t) => t.revokedAt).sort(byRevokedDesc);

  function openCreate(opener: HTMLElement | null) {
    if (blocked || created) return;
    openerRef.current = opener ?? createButtonRef.current;
    setCreating(true);
  }

  function closeCreate() {
    setCreating(false);
    requestAnimationFrame(() => {
      const el = openerRef.current?.isConnected ? openerRef.current : createButtonRef.current;
      el?.focus();
    });
  }

  function onCreated(res: TokenCreateResponse) {
    setCreating(false);
    setCreated(res);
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
    <TokenRevealOnce token={created.token} name={created.meta.name} onClose={closeReveal} />
  ) : creating ? (
    <CreateTokenPanel org={org.slug} projects={projects} onCreated={onCreated} onClose={closeCreate} />
  ) : null;

  return (
    <div>
      <PageHeader
        title="API tokens"
        actions={
          active.length > 0 ? (
            <GuardedButton
              ref={createButtonRef}
              variant="primary"
              aria-expanded={creating}
              disabled={created !== null}
              onClick={(e) => openCreate(e.currentTarget)}
            >
              <PlusIcon strokeWidth={1.5} aria-hidden="true" />
              Create token
            </GuardedButton>
          ) : undefined
        }
      />

      {panel}

      <div className="flex flex-col gap-8">
        {active.length === 0 ? (
          panel ? null : (
            <EmptyState
              icon="key"
              title="No API tokens"
              body="Create a token to give your CLI or deployment access to secrets."
              action={
                <GuardedButton ref={createButtonRef} variant="primary" onClick={(e) => openCreate(e.currentTarget)}>
                  Create token
                </GuardedButton>
              }
            />
          )
        ) : (
          <ViewfinderFrame>
            <section
              ref={tableRef}
              tabIndex={-1}
              aria-label="API tokens"
              className="reading-plate overflow-x-auto outline-offset-2"
            >
              <Table>
                <TableCaption>API tokens in {org.name}</TableCaption>
                <TableHeader>
                  <TableRow className="bg-chrome hover:bg-chrome max-sm:h-10">
                    <TableHead scope="col">Name</TableHead>
                    <TableHead scope="col" className="max-md:hidden">
                      Token
                    </TableHead>
                    <TableHead scope="col">Access</TableHead>
                    <TableHead scope="col">Limited to</TableHead>
                    <TableHead scope="col" className="max-md:hidden">
                      Last used
                    </TableHead>
                    <TableHead scope="col" className="max-md:hidden">
                      Created
                    </TableHead>
                    <TableHead scope="col">Status</TableHead>
                    <TableHead scope="col" className="w-24 px-2">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {active.map((t) => (
                    <TokenRow key={t.id} token={t} onRevoke={setTarget} />
                  ))}
                </TableBody>
              </Table>
            </section>
          </ViewfinderFrame>
        )}

        <RevokedSection tokens={revoked} />
      </div>

      <AlertDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !revoking) setTarget(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // The revoked row is gone; land on the table instead of a detached trigger.
            if (revokedRef.current) {
              e.preventDefault();
              revokedRef.current = false;
              (tableRef.current ?? createButtonRef.current)?.focus();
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
