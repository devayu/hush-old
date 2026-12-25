"use client";

import type { SecretMetaItem, SharedKeysResponse, SharedSource } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import {
  type EnvTarget,
  linkSecretsAction,
  listSharedKeysAction,
  unlinkSecretAction,
} from "@/app/(app)/[org]/[project]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { SearchField } from "@/components/q/search-field";
import { Skeleton } from "@/components/q/skeleton";
import { WorkspaceLink } from "@/components/q/workspace-link";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { filterKeys, plural, projectsUsing, upperKey, validateKey } from "@/lib/secrets";

/** More shared keys than this get a search field. */
const SEARCH_FROM = 8;

type Load = { s: "loading" } | { s: "error" } | { s: "ready"; data: SharedKeysResponse };

/** Gives keys of this environment the value of a shared key. Each one can have another name here. */
export function LinkKeysDialog({
  target,
  items,
  onClose,
}: {
  target: EnvTarget;
  /** The keys that are already in this environment. */
  items: ReadonlyMap<string, SecretMetaItem>;
  onClose: () => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [load, setLoad] = React.useState<Load>({ s: "loading" });
  const [from, setFrom] = React.useState(target.env);
  const [query, setQuery] = React.useState("");
  /** Shared key -> its name here. */
  const [chosen, setChosen] = React.useState<ReadonlyMap<string, string>>(new Map());
  const [replace, setReplace] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    listSharedKeysAction(target.org)
      .then((r) => {
        if (!live) return;
        if (!r.ok) return setLoad({ s: "error" });
        const { environments, keys } = r.data;
        setLoad({ s: "ready", data: r.data });
        // The one with the same name when it holds something, or the first that does.
        const filled = environments.filter((e) => keys.some((k) => k.values[e.slug])).map((e) => e.slug);
        setFrom((env) => (filled.includes(env) ? env : (filled[0] ?? environments[0]?.slug ?? env)));
      })
      .catch(() => live && setLoad({ s: "error" }));
    return () => {
      live = false;
    };
  }, [target.org]);

  const keys = load.s === "ready" ? load.data.keys : [];
  const offered = keys.filter((k) => k.values[from]);
  const shown = filterKeys(offered, query);
  const links = [...chosen].map(([key, name]) => ({ key: name, shared: { key, env: from } }));
  const names = links.map((l) => l.key);
  const problem = (name: string) =>
    validateKey(name) ??
    (names.filter((n) => n === name).length > 1 ? "Two shared keys can't have the same name here." : undefined);
  const taken = names.filter((n) => items.has(n));
  const invalid = names.some((n) => problem(n));

  /** Linked here already, under any name. */
  const nameHere = (key: string) =>
    [...items.values()].find((i) => i.shared?.key === key && i.shared.env === from)?.key;

  function choose(key: string, name: string | null) {
    const next = new Map(chosen);
    if (name === null) next.delete(key);
    else next.set(key, name);
    setChosen(next);
    setError(null);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || links.length === 0 || invalid || (taken.length > 0 && !replace)) return;
    setPending(true);
    setError(null);
    const r = await linkSecretsAction(target, links, replace).catch(() => null);
    if (r?.ok) {
      toast(
        links.length === 1
          ? `${names[0]} in ${target.env} now uses a shared key.`
          : `${links.length} keys in ${target.env} now use shared keys.`,
      );
      onClose();
      router.refresh();
      return;
    }
    setPending(false);
    if (!r) fail("network");
    else if (!fail(r.error)) setError(r.error.message || "Couldn't link the keys. Try again.");
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Use shared keys in {target.env}</DialogTitle>
          <DialogDescription>A change to a shared key reaches every environment that uses it.</DialogDescription>
        </DialogHeader>
        {load.s === "loading" ? (
          <div role="status" aria-label="Loading shared keys" className="q-delayed flex flex-col">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex h-12 items-center border-line border-b last:border-b-0">
                <Skeleton className="w-40" />
              </div>
            ))}
          </div>
        ) : load.s === "error" ? (
          <p role="alert" className="type-body text-destructive-text">
            Couldn't read the shared keys. Close this and try again.
          </p>
        ) : keys.length === 0 ? (
          <div className="flex flex-col items-start gap-4">
            <p className="type-body text-foreground-2 text-pretty">
              There are no shared keys yet. Save one first, then use it in as many projects as you like.
            </p>
            <Button asChild variant="primary" size="form">
              <WorkspaceLink href={`/${target.org}/shared?new=1`}>Add a shared key</WorkspaceLink>
            </Button>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-col gap-4">
            <div className="flex items-end justify-between gap-3">
              <div className="flex w-40 flex-col gap-2">
                <Label htmlFor={`${ids}-from`}>Value from</Label>
                <Select
                  value={from}
                  onValueChange={(env) => {
                    setFrom(env);
                    setChosen(new Map());
                  }}
                  disabled={pending}
                >
                  <SelectTrigger id={`${ids}-from`} className="font-mono sm:text-[13px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {load.data.environments.map((e) => (
                      <SelectItem key={e.slug} value={e.slug} className="font-mono">
                        {e.slug}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {offered.length > SEARCH_FROM ? (
                <SearchField label="Filter shared keys" value={query} onChange={setQuery} className="w-48" />
              ) : null}
            </div>
            {shown.length === 0 ? (
              <p className="type-body text-foreground-2">
                {offered.length === 0 ? `No shared key has a value for ${from}.` : `No keys match “${query.trim()}”.`}
              </p>
            ) : (
              <ul aria-label="Shared keys" className="max-h-72 overflow-y-auto bg-surface">
                {shown.map(({ key, usedBy }) => {
                  const here = nameHere(key);
                  const name = chosen.get(key);
                  const uses = projectsUsing(usedBy);
                  const issue = name === undefined ? undefined : problem(name);
                  const id = `${ids}-${key}`;
                  return (
                    <li key={key} className="flex flex-col gap-2 border-line border-b px-3 py-2.5 last:border-b-0">
                      <div className="flex min-w-0 items-center gap-3">
                        <Checkbox
                          id={id}
                          checked={here !== undefined || name !== undefined}
                          disabled={pending || here !== undefined}
                          onCheckedChange={(v) => choose(key, v === true ? key : null)}
                        />
                        <Label htmlFor={id} className="min-w-0 flex-1 type-mono [overflow-wrap:anywhere]">
                          {key}
                        </Label>
                        <span className="shrink-0 type-caption text-foreground-3">
                          {here
                            ? "Used here"
                            : uses.length > 0
                              ? plural(uses.length, "project", "projects")
                              : "Not used yet"}
                        </span>
                      </div>
                      {name === undefined ? null : (
                        <div className="q-panel-in flex flex-col gap-1.5 pl-7">
                          <div className="flex items-center gap-3">
                            <Label htmlFor={`${id}-name`} className="shrink-0 type-caption text-foreground-2">
                              Name here
                            </Label>
                            <Input
                              id={`${id}-name`}
                              value={name}
                              readOnly={pending}
                              autoComplete="off"
                              autoCorrect="off"
                              spellCheck={false}
                              className="h-8 font-mono sm:text-[13px]"
                              aria-invalid={issue ? true : undefined}
                              aria-describedby={issue ? `${id}-error` : undefined}
                              onChange={(e) => choose(key, upperKey(e.target.value))}
                            />
                          </div>
                          <FieldError id={`${id}-error`}>{issue}</FieldError>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {taken.length > 0 ? (
              <div className="flex flex-col gap-2 border-l-2 border-l-warning bg-surface px-3.5 py-2.5">
                <p className="type-body text-foreground [overflow-wrap:anywhere]">
                  {taken.join(", ")} already {taken.length === 1 ? "has a value" : "have values"} in {target.env}.
                </p>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`${ids}-replace`}
                    checked={replace}
                    disabled={pending}
                    onCheckedChange={(v) => setReplace(v === true)}
                  />
                  <Label htmlFor={`${ids}-replace`} className="type-body">
                    Replace with the shared key
                  </Label>
                </div>
                <p className="type-caption text-foreground-3">The old value stays in the version history.</p>
              </div>
            ) : null}
            {from === "prod" && chosen.size > 0 ? (
              <p className="type-caption text-foreground-3 text-pretty">
                If one project leaks a shared key, every project that uses it needs a new one.
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="type-caption text-destructive-text [overflow-wrap:anywhere]">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <GuardedButton
                type="submit"
                variant="primary"
                size="form"
                aria-busy={pending}
                disabled={pending || links.length === 0 || invalid || (taken.length > 0 && !replace)}
              >
                <PendingLabel
                  pending={pending}
                  idle={
                    links.length === 0 ? "Use shared keys" : `Use ${plural(links.length, "shared key", "shared keys")}`
                  }
                  busy="Linking…"
                />
              </GuardedButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function UnlinkDialog({
  target,
  secretKey,
  shared,
  onClose,
}: {
  target: EnvTarget;
  secretKey: string;
  shared: SharedSource;
  onClose: () => void;
}) {
  const router = useRouter();
  const fail = useActionFailure();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function confirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    const r = await unlinkSecretAction(target, secretKey).catch(() => null);
    if (r?.ok) {
      toast(`Unlinked ${secretKey} in ${target.env}. It kept its value.`);
      onClose();
      router.refresh();
      return;
    }
    setPending(false);
    if (!r) fail("network");
    else if (!fail(r.error)) setError(r.error.message || "Couldn't unlink. Try again.");
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            Unlink <span className="font-mono">{secretKey}</span> in {target.project} {target.env}?
          </DialogTitle>
          <DialogDescription className="text-pretty">
            It keeps the value it has now, as a key of its own. Later changes to the shared key{" "}
            <span className="type-mono-sm text-foreground [overflow-wrap:anywhere]">{shared.key}</span> no longer reach
            it.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="type-caption text-destructive-text">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <GuardedButton
            variant="primary"
            size="form"
            onClick={() => void confirm()}
            disabled={pending}
            aria-busy={pending}
          >
            <PendingLabel pending={pending} idle="Unlink and keep the value" busy="Unlinking…" />
          </GuardedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
