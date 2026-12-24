"use client";

import type { TokenCreateResponse } from "@hush/shared";
import * as React from "react";
import { createTokenAction } from "@/app/(app)/[org]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { ProofFields, useAccount, useProof } from "@/components/shell/account";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { detailFor } from "@/lib/action-result";
import { parseDays } from "@/lib/format";

export type ProjectOption = { slug: string; name: string; envs: { slug: string; name: string }[] };

const ALL = "__all";
const EXPIRY = [
  { value: "1h", label: "1 hour" },
  { value: "8h", label: "8 hours" },
  { value: "1", label: "1 day" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "never", label: "Never" },
  { value: "custom", label: "Custom" },
] as const;
type Expiry = (typeof EXPIRY)[number]["value"];

type Field = "name" | "scope" | "project" | "env" | "expires";
type Errors = Partial<Record<Field | "form", string>>;

/** Inline create panel (DESIGN §7). On success the parent swaps it for TokenRevealOnce. */
export function CreateTokenPanel({
  org,
  projects,
  onCreated,
  onClose,
}: {
  org: string;
  projects: ProjectOption[];
  onCreated: (res: TokenCreateResponse) => void;
  onClose: () => void;
}) {
  const fail = useActionFailure();
  const ids = React.useId();
  const nameRef = React.useRef<HTMLInputElement>(null);
  const daysRef = React.useRef<HTMLInputElement>(null);
  const proof = useProof();
  const emailEnabled = useAccount()?.emailEnabled ?? false;
  const [alerts, setAlerts] = React.useState(true);
  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState<"read" | "write">("read");
  const [project, setProject] = React.useState<string>(ALL);
  const [env, setEnv] = React.useState<string>(ALL);
  const [expiry, setExpiry] = React.useState<Expiry>("90");
  const [days, setDays] = React.useState("");
  const [errors, setErrors] = React.useState<Errors>({});
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const envOptions = projects.find((p) => p.slug === project)?.envs ?? [];

  function clear(f: Field) {
    setErrors((e) => ({ ...e, [f]: undefined, form: undefined }));
  }

  function focusFirst(e: Errors) {
    if (e.name) nameRef.current?.focus();
    else if (e.expires && expiry === "custom") daysRef.current?.focus();
    else if (e.project || e.env || e.scope || e.expires)
      document
        .getElementById(`${ids}-${e.scope ? "scope" : e.project ? "project" : e.env ? "env" : "expires"}`)
        ?.focus();
  }

  async function onSubmit(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (pending) return;
    const errs: Errors = {};
    if (!name.trim()) errs.name = "Name is required.";
    let expiresInDays: number | null = null;
    let expiresInHours: number | null = null;
    if (expiry === "custom") {
      expiresInDays = parseDays(days);
      if (expiresInDays === null) errs.expires = "Enter a whole number of days, 1 or more.";
    } else if (expiry.endsWith("h")) {
      expiresInHours = Number.parseInt(expiry, 10);
      // An API that does not know hours yet falls back to a day instead of to no expiry.
      expiresInDays = 1;
    } else if (expiry !== "never") expiresInDays = Number(expiry);
    const missing = proof.missing();
    setErrors(errs);
    if (missing.password || missing.code) proof.reject(missing);
    // Earlier fields win the focus when both are wrong.
    focusFirst(errs);
    if (Object.keys(errs).length > 0 || missing.password || missing.code) return;

    setPending(true);
    let result: Awaited<ReturnType<typeof createTokenAction>>;
    try {
      result = await createTokenAction(org, {
        name: name.trim(),
        scope,
        project: project === ALL ? null : project,
        env: project === ALL || env === ALL ? null : env,
        expiresInDays,
        expiresInHours,
        alerts,
        ...proof.body(),
      });
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    setPending(false);
    if (result.ok) {
      onCreated(result.data);
      return;
    }
    const err = result.error;
    if (fail(err) || proof.failed(err.code)) return;
    let next: Errors;
    if (err.status === 400 && err.details?.length) {
      next = {
        name: detailFor(err, "name"),
        scope: detailFor(err, "scope"),
        project: detailFor(err, "project"),
        env: detailFor(err, "env"),
        expires: detailFor(err, "expiresInHours") ?? detailFor(err, "expiresInDays"),
      };
      if (!Object.values(next).some(Boolean)) next.form = err.details.map((d) => d.message).join(" ");
    } else if (err.status === 429) {
      next = { form: "Too many attempts. Try again in a minute." };
    } else {
      next = { form: err.message || "Couldn't create the token. Try again." };
    }
    setErrors(next);
    focusFirst(next);
  }

  const invalid = (f: Field) => (errors[f] ? true : undefined);
  const describedBy = (f: Field) => (errors[f] ? `${ids}-${f}-error` : undefined);

  return (
    <ViewfinderFrame as="section" aria-label="Create token" className="q-panel-in p-4 sm:p-6">
      <h2 className="mb-5 type-title">New API token</h2>
      <form
        onSubmit={onSubmit}
        noValidate
        onKeyDown={(e) => {
          // Esc inside an open Select (portalled, outside this DOM subtree) only closes that menu.
          if (e.key === "Escape" && !pending && e.currentTarget.contains(e.target as Node)) {
            e.preventDefault();
            onClose();
          }
        }}
        className="q-enter flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex min-w-56 flex-1 flex-col gap-2 max-sm:min-w-full">
            <Label htmlFor={`${ids}-name`}>Name</Label>
            <Input
              ref={nameRef}
              id={`${ids}-name`}
              placeholder="ci-deploy"
              autoComplete="off"
              spellCheck={false}
              value={name}
              readOnly={pending}
              maxLength={120}
              aria-invalid={invalid("name")}
              aria-describedby={describedBy("name")}
              onChange={(e) => {
                setName(e.target.value);
                clear("name");
              }}
            />
            <FieldError id={`${ids}-name-error`}>{errors.name}</FieldError>
          </div>
          <div className="flex flex-col gap-2">
            <span id={`${ids}-scope-label`} className="type-label text-foreground">
              Access
            </span>
            <ToggleGroup
              id={`${ids}-scope`}
              type="single"
              value={scope}
              disabled={pending}
              aria-labelledby={`${ids}-scope-label`}
              aria-describedby={describedBy("scope")}
              onValueChange={(v) => {
                if (v === "read" || v === "write") {
                  setScope(v);
                  clear("scope");
                }
              }}
            >
              <ToggleGroupItem value="read">Read only</ToggleGroupItem>
              <ToggleGroupItem value="write">Read and write</ToggleGroupItem>
            </ToggleGroup>
            <FieldError id={`${ids}-scope-error`}>{errors.scope}</FieldError>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={`${ids}-project`}>Project</Label>
            <Select
              value={project}
              disabled={pending}
              onValueChange={(v) => {
                setProject(v);
                setEnv(ALL);
                clear("project");
                clear("env");
              }}
            >
              <SelectTrigger
                id={`${ids}-project`}
                aria-invalid={invalid("project")}
                aria-describedby={describedBy("project")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All projects</SelectItem>
                {projects.length > 0 ? <SelectSeparator /> : null}
                {projects.map((p) => (
                  <SelectItem key={p.slug} value={p.slug} className="font-mono text-[13px]">
                    {p.slug}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError id={`${ids}-project-error`}>{errors.project}</FieldError>
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={`${ids}-env`}>Environment</Label>
            <Select
              value={env}
              disabled={pending || project === ALL}
              onValueChange={(v) => {
                setEnv(v);
                clear("env");
              }}
            >
              <SelectTrigger id={`${ids}-env`} aria-invalid={invalid("env")} aria-describedby={describedBy("env")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All environments</SelectItem>
                {envOptions.length > 0 ? <SelectSeparator /> : null}
                {envOptions.map((e) => (
                  <SelectItem key={e.slug} value={e.slug} className="font-mono text-[13px]">
                    {e.slug}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError id={`${ids}-env-error`}>{errors.env}</FieldError>
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={`${ids}-expires`}>Expires</Label>
            <div className="flex gap-3 sm:flex-col">
              <Select
                value={expiry}
                disabled={pending}
                onValueChange={(v) => {
                  setExpiry(v as Expiry);
                  clear("expires");
                  if (v === "custom") requestAnimationFrame(() => daysRef.current?.focus());
                }}
              >
                <SelectTrigger
                  id={`${ids}-expires`}
                  aria-invalid={expiry !== "custom" ? invalid("expires") : undefined}
                  aria-describedby={expiry !== "custom" ? describedBy("expires") : undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRY.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {expiry === "custom" ? (
                <Input
                  ref={daysRef}
                  inputMode="numeric"
                  aria-label="Expires in days"
                  placeholder="Days"
                  className="min-w-0 tabular-nums"
                  value={days}
                  readOnly={pending}
                  aria-invalid={invalid("expires")}
                  aria-describedby={describedBy("expires")}
                  onChange={(e) => {
                    setDays(e.target.value);
                    clear("expires");
                  }}
                />
              ) : null}
            </div>
            <FieldError id={`${ids}-expires-error`}>{errors.expires}</FieldError>
          </div>
        </div>

        {emailEnabled ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${ids}-alerts`} className="flex min-h-6 w-fit items-center gap-3">
              <Checkbox
                id={`${ids}-alerts`}
                checked={alerts}
                disabled={pending}
                aria-describedby={`${ids}-alerts-note`}
                onCheckedChange={(v) => setAlerts(v === true)}
              />
              Email me about unusual use
            </Label>
            <p id={`${ids}-alerts-note`} className="pl-7 type-caption text-foreground-3">
              Use from a new network, or many secrets read in an hour. Turn it off for CI, where the network changes
              often.
            </p>
          </div>
        ) : null}

        <div className="flex max-w-sm flex-col gap-2">
          <ProofFields proof={proof} disabled={pending} />
          <p className="type-caption text-foreground-3">Tokens keep working after you sign out, until they expire.</p>
        </div>

        {errors.form ? (
          <p role="alert" className="type-caption text-destructive-text">
            {errors.form}
          </p>
        ) : null}

        <div className="flex gap-4">
          <GuardedButton type="submit" variant="primary" size="form" aria-busy={pending} disabled={pending}>
            <PendingLabel pending={pending} idle="Create token" busy="Creating…" />
          </GuardedButton>
          <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
        </div>
      </form>
    </ViewfinderFrame>
  );
}
