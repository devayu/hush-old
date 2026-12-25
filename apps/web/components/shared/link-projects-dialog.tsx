"use client";

import type { ProjectListItem, SharedKeyItem } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { type LinkPlace, linkPlacesAction, listProjectsAction } from "@/app/(app)/[org]/[project]/actions";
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
import { plural, upperKey, validateKey } from "@/lib/secrets";

/** More projects than this get a search field. */
const SEARCH_FROM = 8;

type Load = { s: "loading" } | { s: "error" } | { s: "ready"; projects: ProjectListItem[] };
type Place = { project: string; env: string };

const idOf = (p: Place) => `${p.project}/${p.env}`;
const listed = (places: Place[]) => {
  const names = places.map((p) => `${p.project} ${p.env}`);
  return names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
};

/** The other direction of `LinkKeysDialog`: one shared key, and the environments of any project that get it. */
export function LinkProjectsDialog({ org, item, onClose }: { org: string; item: SharedKeyItem; onClose: () => void }) {
  const router = useRouter();
  const fail = useActionFailure();
  const ids = React.useId();
  const [load, setLoad] = React.useState<Load>({ s: "loading" });
  const [query, setQuery] = React.useState("");
  const [name, setName] = React.useState(item.key);
  const [chosen, setChosen] = React.useState<ReadonlyMap<string, Place>>(new Map());
  /** Environment -> the value it takes, for one that the shared key has no value of its own for. */
  const [picked, setPicked] = React.useState<Readonly<Record<string, string>>>({});
  const [taken, setTaken] = React.useState<Place[]>([]);
  const [replace, setReplace] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    listProjectsAction(org)
      .then((r) => live && setLoad(r.ok ? { s: "ready", projects: r.data.projects } : { s: "error" }))
      .catch(() => live && setLoad({ s: "error" }));
    return () => {
      live = false;
    };
  }, [org]);

  const projects = load.s === "ready" ? load.projects : [];
  const q = query.trim().toLowerCase();
  const shown = projects.filter((p) => p.slug.includes(q) || p.name.toLowerCase().includes(q));
  const filled = Object.keys(item.values).filter((env) => item.values[env]);
  const used = new Set(item.usedBy.map(idOf));
  // One that got linked meanwhile is done.
  const todo = [...chosen.values()].filter((p) => !used.has(idOf(p)));
  const sourceOf = (env: string) => (filled.includes(env) ? env : picked[env]);
  const without = [...new Set(todo.map((p) => p.env))].filter((env) => !filled.includes(env));
  const places = todo.flatMap((p): LinkPlace[] => {
    const sharedEnv = sourceOf(p.env);
    return sharedEnv ? [{ ...p, sharedEnv }] : [];
  });
  const issue = validateKey(name);
  const ready = todo.length > 0 && places.length === todo.length && !issue && (taken.length === 0 || replace);

  /** The answer about what is taken was for the last choice. */
  function changed() {
    setTaken([]);
    setReplace(false);
    setError(null);
  }

  function choose(place: Place, on: boolean) {
    const next = new Map(chosen);
    if (on) next.set(idOf(place), place);
    else next.delete(idOf(place));
    setChosen(next);
    changed();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || !ready) return;
    setPending(true);
    setError(null);
    const r = await linkPlacesAction(org, item.key, name, places, replace).catch(() => null);
    setPending(false);
    if (!r) return void fail("network");
    if (!r.ok) {
      if (!fail(r.error)) setError(r.error.message || "Couldn't link the projects. Try again.");
      return;
    }
    const { linked, failed } = r.data;
    if (r.data.taken.length > 0) return setTaken(r.data.taken);
    router.refresh();
    if (failed.length > 0) {
      // What is linked shows as such. Try again links only the rest.
      setChosen(new Map(failed.map(({ place }) => [idOf(place), { project: place.project, env: place.env }])));
      setError(
        `Linked in ${plural(linked.length, "environment", "environments")}, but not in ${listed(failed.map((f) => f.place))}. ${failed[0]?.message ?? ""}`,
      );
      return;
    }
    toast(
      linked.length === 1
        ? `${name} in ${listed(linked)} now uses the shared key.`
        : `${name} in ${linked.length} environments now uses the shared key.`,
    );
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            Link projects to <span className="font-mono">{item.key}</span>
          </DialogTitle>
          <DialogDescription>
            Tick where it should be used. Each environment gets the value saved for it.
          </DialogDescription>
        </DialogHeader>
        {load.s === "loading" ? (
          <div role="status" aria-label="Loading projects" className="q-delayed flex flex-col">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex h-12 items-center border-line border-b last:border-b-0">
                <Skeleton className="w-40" />
              </div>
            ))}
          </div>
        ) : load.s === "error" ? (
          <p role="alert" className="type-body text-destructive-text">
            Couldn't read the projects. Close this and try again.
          </p>
        ) : projects.length === 0 ? (
          <div className="flex flex-col items-start gap-4">
            <p className="type-body text-foreground-2 text-pretty">There are no projects yet. Make one first.</p>
            <Button asChild variant="primary" size="form">
              <WorkspaceLink href={`/${org}`}>Go to projects</WorkspaceLink>
            </Button>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-col gap-4">
            {projects.length > SEARCH_FROM ? (
              <SearchField label="Filter projects" value={query} onChange={setQuery} className="w-full" />
            ) : null}
            {shown.length === 0 ? (
              <p className="type-body text-foreground-2 [overflow-wrap:anywhere]" role="status">
                No projects match “{query.trim()}”.
              </p>
            ) : (
              <ul aria-label="Projects" className="max-h-72 overflow-y-auto bg-surface">
                {shown.map((p) => (
                  <li
                    key={p.slug}
                    className="flex min-w-0 items-start gap-x-6 gap-y-2.5 border-line border-b px-3 py-3 last:border-b-0 max-sm:flex-col"
                  >
                    <span className="min-w-0 flex-1 truncate type-body-strong max-sm:w-full" title={p.name}>
                      {p.name}
                    </span>
                    <div className="flex flex-wrap gap-x-5 gap-y-2.5 sm:max-w-[65%] sm:justify-end">
                      {[...p.envs]
                        .sort((a, b) => a.position - b.position)
                        .map(({ slug: env }) => {
                          const place = { project: p.slug, env };
                          const id = `${ids}-${idOf(place)}`;
                          const linked = used.has(idOf(place));
                          return (
                            <span key={env} className="inline-flex items-center gap-2">
                              <Checkbox
                                id={id}
                                aria-label={`${p.slug} ${env}${linked ? ", linked" : ""}`}
                                checked={linked || chosen.has(idOf(place))}
                                disabled={pending || linked}
                                onCheckedChange={(v) => choose(place, v === true)}
                              />
                              <Label htmlFor={id} className="type-mono">
                                {env}
                              </Label>
                            </span>
                          );
                        })}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {without.map((env) => (
              <div key={env} className="q-panel-in flex flex-wrap items-center justify-between gap-3">
                <Label htmlFor={`${ids}-from-${env}`} className="min-w-0 flex-1 type-body [overflow-wrap:anywhere]">
                  There is no value for {env}. Use the one for
                </Label>
                <Select
                  value={picked[env] ?? ""}
                  onValueChange={(from) => setPicked((x) => ({ ...x, [env]: from }))}
                  disabled={pending}
                >
                  <SelectTrigger id={`${ids}-from-${env}`} className="w-40 font-mono sm:text-[13px]">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {filled.map((from) => (
                      <SelectItem key={from} value={from} className="font-mono">
                        {from}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${ids}-name`}>Name in these projects</Label>
              <Input
                id={`${ids}-name`}
                value={name}
                readOnly={pending}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="font-mono sm:text-[13px]"
                aria-invalid={issue ? true : undefined}
                aria-describedby={issue ? `${ids}-name-error` : undefined}
                onChange={(e) => {
                  setName(upperKey(e.target.value));
                  changed();
                }}
              />
              <FieldError id={`${ids}-name-error`}>{issue}</FieldError>
            </div>
            {taken.length > 0 ? (
              <div role="alert" className="flex flex-col gap-2 border-l-2 border-l-warning bg-surface px-3.5 py-2.5">
                <p className="type-body text-foreground [overflow-wrap:anywhere]">
                  {name} already has a value in {listed(taken)}. Nothing was linked yet.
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
            {places.some((p) => p.sharedEnv === "prod") ? (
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
                disabled={pending || !ready}
              >
                <PendingLabel
                  pending={pending}
                  idle={
                    todo.length === 0
                      ? "Link environments"
                      : `Link ${plural(todo.length, "environment", "environments")}`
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
