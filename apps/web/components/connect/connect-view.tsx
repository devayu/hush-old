"use client";

import type { CliLoginRequest, MeResponse } from "@hush/shared";
import * as React from "react";
import { approveComputerAction, refuseComputerAction } from "@/app/(app)/[org]/actions";
import { Code } from "@/components/q/code";
import { EmptyState } from "@/components/q/empty-state";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { PendingLabel } from "@/components/q/pending-label";
import { PixelHeading } from "@/components/q/pixel-heading";
import { RelativeTime } from "@/components/q/relative-time";
import { RetryAfterMessage, useRetryAfter } from "@/components/q/retry-after";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { GuardedButton, useActionFailure, useWritesBlocked } from "@/components/q/write-guard";
import { ProofFields, useProof } from "@/components/shell/account";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ActionResult } from "@/lib/action-result";

type Org = MeResponse["orgs"][number];
type Outcome = "connected" | "refused" | "answered" | "expired";

const OUTCOMES: Record<Outcome, { title: string; body: React.ReactNode }> = {
  connected: {
    title: "Computer connected",
    body: "Go back to your terminal. You can close this page.",
  },
  refused: {
    title: "Request refused",
    body: "That computer didn't get access.",
  },
  answered: {
    title: "Already answered",
    body: (
      <>
        Someone approved or refused this request before. If your terminal is still waiting, run <Code>hush login</Code>{" "}
        again.
      </>
    ),
  },
  expired: {
    title: "This request has expired",
    body: (
      <>
        A request works for 10 minutes. Run <Code>hush login</Code> again to get a new one.
      </>
    ),
  },
};

const ACCESS = {
  write: "It can read and change every secret in your account's projects.",
  read: "It can read every secret, but not change or add any.",
} as const;

/** The page behind `hush login`: compare the code, choose what the computer may do, confirm it's you. */
export function ConnectView({
  id,
  login,
  orgs,
  email,
}: {
  id: string | null;
  login: CliLoginRequest | null;
  orgs: Org[];
  email: string;
}) {
  const [outcome, setOutcome] = React.useState<Outcome | null>(
    !id || !login ? "expired" : login.status === "pending" ? null : "answered",
  );
  const [org, setOrg] = React.useState(orgs[0]?.slug ?? "");
  const doneRef = React.useRef<HTMLDivElement>(null);
  const answeredHere = outcome === "connected" || outcome === "refused";
  // The button that had the focus is gone by now.
  React.useEffect(() => {
    if (answeredHere) doneRef.current?.focus();
  }, [answeredHere]);

  if (outcome || !id || !login) {
    const { title, body } = OUTCOMES[outcome ?? "expired"];
    return (
      <div ref={doneRef} role="status" tabIndex={-1} className="outline-none">
        <EmptyState
          title={title}
          body={body}
          action={
            outcome === "connected" ? (
              <Button asChild>
                <WorkspaceLink href={`/${org}/tokens`}>See connected computers</WorkspaceLink>
              </Button>
            ) : null
          }
        />
      </div>
    );
  }
  return (
    <Page>
      <PageHeader title="Connect a computer" />
      <RequestForm id={id} login={login} orgs={orgs} email={email} org={org} setOrg={setOrg} onDone={setOutcome} />
    </Page>
  );
}

function RequestForm({
  id,
  login,
  orgs,
  email,
  org,
  setOrg,
  onDone,
}: {
  id: string;
  login: CliLoginRequest;
  orgs: Org[];
  email: string;
  org: string;
  setOrg: (slug: string) => void;
  onDone: (outcome: Outcome) => void;
}) {
  const ids = React.useId();
  const proof = useProof();
  const retry = useRetryAfter();
  const fail = useActionFailure();
  const blocked = useWritesBlocked();
  const [scope, setScope] = React.useState<"read" | "write">("write");
  const [pending, setPending] = React.useState<"approve" | "refuse" | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  async function answer(which: "approve" | "refuse", send: () => Promise<ActionResult<null>>) {
    setPending(which);
    setMessage(null);
    const res = await send().catch(() => null);
    setPending(null);
    if (!res) fail("network");
    else if (res.ok) onDone(which === "approve" ? "connected" : "refused");
    else if (res.error.status === 409) onDone("answered");
    else if (res.error.status === 404) onDone("expired");
    else if (res.error.status === 429) retry.start(res.error.retryAfterSeconds ?? 60);
    else if (!fail(res.error) && !proof.failed(res.error.code)) setMessage(res.error.message);
  }

  function approve(e: React.FormEvent) {
    e.preventDefault();
    if (pending || blocked || retry.active) return;
    const missing = proof.missing();
    if (missing.password || missing.code) return proof.reject(missing);
    void answer("approve", () => approveComputerAction(org, id, { scope, ...proof.body() }));
  }

  return (
    <ViewfinderFrame className="max-w-2xl">
      <form method="post" onSubmit={approve} noValidate className="flex flex-col gap-6 p-4 sm:p-8">
        <div className="flex flex-col gap-2">
          <p className="type-body text-foreground-2">Your terminal must show this code:</p>
          <PixelHeading size={33} as="p" aria-label={`Code ${login.code}`}>
            {login.code}
          </PixelHeading>
          <p className="max-w-prose type-body text-pretty text-foreground-2">
            Only continue if you ran <Code>hush login</Code> yourself, just now. If someone sent you this page, refuse:
            their computer would get your secrets.
          </p>
        </div>

        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 type-body [&_dt]:text-foreground-3">
          <dt>Computer</dt>
          <dd className="[overflow-wrap:anywhere]">{login.device}</dd>
          <dt>Address</dt>
          <dd className="tabular-nums [overflow-wrap:anywhere]">{login.ip ?? "Unknown"}</dd>
          <dt>Asked</dt>
          <dd>
            <RelativeTime iso={login.createdAt} className="type-body text-foreground" />
          </dd>
          <dt>Account</dt>
          <dd className="[overflow-wrap:anywhere]">{email}</dd>
        </dl>

        {orgs.length > 1 ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${ids}-org`}>Organization</Label>
            <Select value={org} onValueChange={setOrg} disabled={pending !== null}>
              <SelectTrigger id={`${ids}-org`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {orgs.map((o) => (
                  <SelectItem key={o.slug} value={o.slug}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <span id={`${ids}-access`} className="type-label">
            Access
          </span>
          <ToggleGroup
            type="single"
            value={scope}
            disabled={pending !== null}
            aria-labelledby={`${ids}-access`}
            aria-describedby={`${ids}-access-note`}
            onValueChange={(v) => (v === "read" || v === "write") && setScope(v)}
          >
            <ToggleGroupItem value="write">Read and write</ToggleGroupItem>
            <ToggleGroupItem value="read">Read only</ToggleGroupItem>
          </ToggleGroup>
          <p id={`${ids}-access-note`} className="type-caption text-pretty text-foreground-3">
            {ACCESS[scope]} It stays signed in for 90 days. You can revoke it under Tokens at any time.
          </p>
        </div>

        <ProofFields proof={proof} disabled={pending !== null} />

        <p role="alert" className="type-body text-pretty text-destructive-text empty:hidden">
          {retry.active ? <RetryAfterMessage remaining={retry.remaining} announced={retry.announced} /> : message}
        </p>

        <div className="flex flex-wrap items-center gap-4">
          <GuardedButton
            type="submit"
            variant="primary"
            size="form"
            disabled={pending !== null || retry.active}
            aria-busy={pending === "approve"}
          >
            <PendingLabel pending={pending === "approve"} idle="Connect computer" busy="Connecting…" />
          </GuardedButton>
          <GuardedButton
            size="form"
            disabled={pending !== null}
            aria-busy={pending === "refuse"}
            onClick={() => void answer("refuse", () => refuseComputerAction(id))}
          >
            <PendingLabel pending={pending === "refuse"} idle="Refuse" busy="Refusing…" />
          </GuardedButton>
        </div>
      </form>
    </ViewfinderFrame>
  );
}
