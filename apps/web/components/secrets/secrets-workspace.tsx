"use client";

import { LIMITS, type SecretMetaItem, type SecretsListResponse } from "@hush/shared";
import { MoreHorizontalIcon, PlusIcon, UploadIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { confirmRevealsAction } from "@/app/(app)/[org]/actions";
import { type EnvTab, EnvTabs } from "@/components/env/env-tabs";
import { EmptyState } from "@/components/q/empty-state";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { Pane, PaneBar, PaneFoot, PaneScroll } from "@/components/q/pane";
import { SearchField } from "@/components/q/search-field";
import { useShortcut } from "@/components/q/use-shortcut";
import { GuardedButton, useWritesBlocked } from "@/components/q/write-guard";
import { ProofDialog } from "@/components/shell/proof-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { filterKeys, plural } from "@/lib/secrets";
import { AddSecretRow } from "./add-secret-row";
import { AddValueDialog } from "./add-value-dialog";
import { CopyFromDialog } from "./copy-from-dialog";
import { DeleteEnvDialog, DeleteSecretDialog } from "./delete-dialogs";
import { EditSecretDialog } from "./edit-secret-dialog";
import { FillMissingSheet } from "./fill-missing-sheet";
import { ImportSheet } from "./import-sheet";
import { MissingRow } from "./missing-row";
import { WorkspaceContext } from "./reveal";
import { type RowApi, SecretRow } from "./secret-row";
import { VersionsSheet } from "./versions-sheet";

type Named = { slug: string; name: string };

const COLS = 6;

const desktopQuery = "(min-width: 768px)";
function subscribeDesktop(cb: () => void) {
  const mq = window.matchMedia(desktopQuery);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
/** Server and first client render assume desktop; the value well renders in exactly one place. */
function useDesktop(): boolean {
  return React.useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(desktopQuery).matches,
    () => true,
  );
}

function layerOpen(): boolean {
  return !!document.querySelector("[role=dialog],[role=alertdialog],[role=menu]");
}

export type WorkspaceIntent = { focusKey?: string; openNew?: boolean; openImport?: boolean };

/** `/[org]/[project]/[env]`: the secrets table with reveal, inline add, edit, delete, import and copy-from. */
export function SecretsWorkspace({
  org,
  project,
  envs,
  env,
  list,
  intent,
  vercel,
}: {
  org: Named;
  project: Named;
  envs: EnvTab[];
  env: Named;
  list: SecretsListResponse;
  intent: WorkspaceIntent;
  /** One line about where the secrets go. */
  vercel?: React.ReactNode;
}) {
  const router = useRouter();
  const desktop = useDesktop();
  const blocked = useWritesBlocked();
  const target = React.useMemo(
    () => ({ org: org.slug, project: project.slug, env: env.slug }),
    [org.slug, project.slug, env.slug],
  );
  const [query, setQuery] = React.useState("");
  const [adding, setAdding] = React.useState(!!intent.openNew && !blocked);
  const [importOpen, setImportOpen] = React.useState(!!intent.openImport && !blocked);
  const [copyOpen, setCopyOpen] = React.useState(false);
  const [fillOpen, setFillOpen] = React.useState(false);
  const [deleteEnvOpen, setDeleteEnvOpen] = React.useState(false);
  const [filling, setFilling] = React.useState<{ key: string; el: HTMLElement } | null>(null);
  const [editing, setEditing] = React.useState<SecretMetaItem | null>(null);
  const [deleting, setDeleting] = React.useState<SecretMetaItem | null>(null);
  const [history, setHistory] = React.useState<SecretMetaItem | null>(null);
  const [hideSignal, setHideSignal] = React.useState(0);
  const [message, setMessage] = React.useState("");
  const [focusKey, setFocusKey] = React.useState<string | null>(intent.focusKey ?? null);
  const filterRef = React.useRef<HTMLInputElement>(null);
  const addButtonRef = React.useRef<HTMLButtonElement>(null);
  const tableRef = React.useRef<HTMLTableElement>(null);
  const rowsApi = React.useRef(new Map<string, RowApi>());

  const secrets = list.secrets;
  const byKey = React.useMemo(() => new Map(secrets.map((s) => [s.key, s])), [secrets]);
  const versions = React.useMemo(() => new Map(secrets.map((s) => [s.key, s.version])), [secrets]);
  const keySet = React.useMemo(() => new Set(secrets.map((s) => s.key)), [secrets]);
  const visible = React.useMemo(() => filterKeys(secrets, query), [secrets, query]);
  const full = secrets.length >= LIMITS.secretsPerEnvironment;

  const announce = React.useCallback((msg: string) => {
    setMessage("");
    requestAnimationFrame(() => setMessage(msg));
  }, []);
  const hideAll = React.useCallback(() => setHideSignal((n) => n + 1), []);
  const [confirming, setConfirming] = React.useState(false);
  const confirmed = React.useRef<((ok: boolean) => void)[]>([]);
  // Rows that hit the limit together share one dialog.
  const confirm = React.useCallback(() => {
    setConfirming(true);
    return new Promise<boolean>((resolve) => confirmed.current.push(resolve));
  }, []);
  const ctx = React.useMemo(() => ({ target, announce, hideSignal, confirm }), [target, announce, hideSignal, confirm]);

  const register = React.useCallback((key: string, api: RowApi | null) => {
    if (api) rowsApi.current.set(key, api);
    else rowsApi.current.delete(key);
  }, []);
  const onEdit = React.useCallback((key: string) => setEditing(byKey.get(key) ?? null), [byKey]);
  const onHistory = React.useCallback((key: string) => setHistory(byKey.get(key) ?? null), [byKey]);
  const onDelete = React.useCallback((key: string) => setDeleting(byKey.get(key) ?? null), [byKey]);

  // Strip ?key / ?new / ?import once handled, so a refresh doesn't reopen anything.
  React.useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // Focus a row's Show value button once it exists (?key=, or after adding a secret).
  React.useEffect(() => {
    if (!focusKey || !keySet.has(focusKey)) return;
    const row = tableRef.current?.querySelector<HTMLElement>(`tr[data-secret-key="${CSS.escape(focusKey)}"]`);
    const btn = row?.querySelector<HTMLElement>("[data-action=reveal]");
    if (btn) {
      btn.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "center" });
    }
    setFocusKey(null);
  }, [focusKey, keySet]);

  // Hide every value when the tab is hidden.
  React.useEffect(() => {
    const onVis = () => document.visibilityState === "hidden" && hideAll();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [hideAll]);

  // Esc hides all values (unless a dialog or an edit is consuming it).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || layerOpen()) return;
      hideAll();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hideAll]);

  function focusedKey(): string | null {
    const row = document.activeElement?.closest<HTMLElement>("tr[data-secret-key]");
    return row?.dataset.secretKey ?? null;
  }

  function moveRow(delta: number) {
    const buttons = Array.from(tableRef.current?.querySelectorAll<HTMLElement>("[data-action=reveal]") ?? []);
    if (buttons.length === 0) return;
    const cur = focusedKey();
    const idx = cur ? buttons.findIndex((b) => b.closest("tr")?.dataset.secretKey === cur) : -1;
    const next =
      idx === -1 ? (delta > 0 ? 0 : buttons.length - 1) : Math.max(0, Math.min(buttons.length - 1, idx + delta));
    buttons[next]?.focus();
  }

  function openAdd() {
    if (blocked || full) return;
    setQuery("");
    setAdding(true);
  }

  function closeAdd() {
    setAdding(false);
    requestAnimationFrame(() => addButtonRef.current?.focus());
  }

  useShortcut("/", () => filterRef.current?.focus());
  useShortcut("n", openAdd, !adding);
  useShortcut("i", () => !blocked && setImportOpen(true));
  useShortcut("j", () => moveRow(1));
  useShortcut("k", () => moveRow(-1));
  useShortcut("R", hideAll);
  useShortcut("r", () => {
    const k = focusedKey();
    if (k) rowsApi.current.get(k)?.toggle();
  });
  useShortcut("c", () => {
    const k = focusedKey();
    if (k) rowsApi.current.get(k)?.copy();
  });
  useShortcut("e", () => {
    const k = focusedKey();
    if (k && !blocked) onEdit(k);
  });
  const onDeleteKey = () => {
    const k = focusedKey();
    if (k && !blocked) onDelete(k);
  };
  useShortcut("Delete", onDeleteKey);
  useShortcut("Backspace", onDeleteKey);

  function afterDelete(key: string) {
    setDeleting(null);
    // Hand focus to the neighbouring row, or the filter / Add button when the table empties.
    const buttons = Array.from(tableRef.current?.querySelectorAll<HTMLElement>("[data-action=reveal]") ?? []);
    const idx = buttons.findIndex((b) => b.closest("tr")?.dataset.secretKey === key);
    const next = buttons[idx + 1] ?? buttons[idx - 1];
    const nextKey = next?.closest("tr")?.dataset.secretKey;
    if (nextKey) setFocusKey(nextKey);
    else requestAnimationFrame(() => (filterRef.current ?? addButtonRef.current)?.focus());
  }

  const currentProject = {
    slug: project.slug,
    name: project.name,
    envs: envs.map((e) => ({ slug: e.slug, position: e.position })),
  };

  const headerActions = (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="icon" aria-label={`More actions for ${env.slug}`}>
            <MoreHorizontalIcon strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={blocked} onSelect={() => setCopyOpen(true)}>
            Copy from another environment
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={blocked} onSelect={() => setDeleteEnvOpen(true)}>
            Delete environment
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <GuardedButton variant="secondary" onClick={() => setImportOpen(true)} aria-keyshortcuts="i">
        <UploadIcon strokeWidth={1.5} aria-hidden="true" />
        <span className="max-sm:sr-only">Import .env</span>
      </GuardedButton>
      <GuardedButton
        ref={addButtonRef}
        variant="primary"
        onClick={openAdd}
        disabled={full}
        aria-expanded={adding}
        aria-keyshortcuts="n"
      >
        <PlusIcon strokeWidth={1.5} aria-hidden="true" />
        <span className="max-sm:sr-only">Add secret</span>
      </GuardedButton>
    </>
  );

  const missing = query.trim()
    ? list.missing.filter((k) => k.toLowerCase().includes(query.trim().toLowerCase()))
    : list.missing;
  const total = secrets.length + list.missing.length;
  const shown = visible.length + missing.length;

  return (
    <WorkspaceContext.Provider value={ctx}>
      <Page fit>
        <PageHeader title={project.name} projectSlug={project.slug} status={vercel} actions={headerActions} />
        <div className="mb-4 shrink-0">
          <EnvTabs org={org.slug} project={project.slug} envs={envs} active={env.slug} />
        </div>

        {total === 0 && !adding ? (
          <EmptyState
            title={`No secrets in ${env.slug}`}
            body="Add them one at a time, or bring a whole file."
            action={
              <GuardedButton variant="secondary" onClick={() => setImportOpen(true)}>
                Paste a .env file
              </GuardedButton>
            }
          />
        ) : (
          <Pane>
            <PaneBar>
              <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-4 type-label text-foreground-2">
                <p className="tabular-nums" role="status">
                  {query.trim()
                    ? `${shown} of ${plural(total, "key", "keys")}`
                    : plural(secrets.length, "secret", "secrets")}
                  {full ? ", the limit" : null}
                </p>
                {list.missing.length > 0 && !query.trim() ? (
                  <>
                    <span className="inline-flex items-center gap-2 tabular-nums">
                      <span aria-hidden="true" className="dither-50 dither-ink-muted size-3" />
                      {list.missing.length} missing
                    </span>
                    <GuardedButton
                      variant="ghost"
                      className="relative -mx-2 px-2 type-label text-accent-text max-sm:h-8 max-sm:after:absolute max-sm:after:-inset-y-1.5 max-sm:after:inset-x-0"
                      onClick={() => setFillOpen(true)}
                    >
                      Fill missing
                    </GuardedButton>
                  </>
                ) : null}
              </div>
              {total > 0 ? (
                <SearchField
                  ref={filterRef}
                  label="Filter keys"
                  shortcut="/"
                  value={query}
                  onChange={setQuery}
                  className="w-56 sm:[&_input]:h-8"
                />
              ) : null}
            </PaneBar>
            {/* Focus moves by row, so leave room for the sticky header. */}
            <PaneScroll className="scroll-pt-row overflow-x-auto">
              <table ref={tableRef} className="w-full border-separate border-spacing-0 type-body md:table-fixed">
                <caption className="sr-only">Secrets in {env.slug}</caption>
                {/* Fixed widths from 768 up (Key takes the rest); below that the key cell stacks everything. By shows from 1280. */}
                <colgroup>
                  <col />
                  <col className="md:w-[28%]" />
                  <col className="md:w-16" />
                  <col className="md:w-24" />
                  <col className="md:w-0 xl:w-40" />
                  <col className="md:w-28" />
                </colgroup>
                <thead>
                  <tr>
                    {[
                      ["Key", ""],
                      ["Value", "max-md:hidden"],
                      ["Ver", "max-md:hidden"],
                      ["Updated", "max-md:hidden"],
                      ["By", "max-md:hidden max-xl:px-0 max-xl:text-[0px]"],
                    ].map(([label, cls]) => (
                      <th
                        key={label}
                        scope="col"
                        className={`sticky top-0 z-10 h-row border-line border-b bg-surface px-pane text-left align-middle type-th text-foreground-3 max-md:h-8 ${cls}`}
                      >
                        {label}
                      </th>
                    ))}
                    <th
                      scope="col"
                      className="sticky top-0 z-10 h-row border-line border-b bg-surface px-pane text-right max-md:h-8 align-middle type-th text-foreground-3 max-md:w-px"
                    >
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {adding ? (
                    <AddSecretRow
                      target={target}
                      existing={keySet}
                      colSpan={COLS}
                      onClose={closeAdd}
                      onAdded={(key) => {
                        setAdding(false);
                        setFocusKey(key);
                        router.refresh();
                      }}
                      onEditExisting={(key) => {
                        setAdding(false);
                        onEdit(key);
                      }}
                    />
                  ) : null}
                  {visible.map((s) => (
                    <SecretRow
                      key={s.key}
                      item={s}
                      desktop={desktop}
                      register={register}
                      onEdit={onEdit}
                      onHistory={onHistory}
                      onDelete={onDelete}
                    />
                  ))}
                  {missing.map((key) => (
                    <MissingRow key={key} name={key} env={env.slug} desktop={desktop} onAdd={setFilling} />
                  ))}
                </tbody>
              </table>
              {total > 0 && shown === 0 ? (
                <div className="flex flex-col items-start gap-4 p-8 max-sm:p-4">
                  <p className="type-body text-foreground-2 [overflow-wrap:anywhere]" role="status">
                    No keys match “{query.trim()}”.
                  </p>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setQuery("");
                      filterRef.current?.focus();
                    }}
                  >
                    Clear filter
                  </Button>
                </div>
              ) : null}
            </PaneScroll>
            {secrets.length > 0 ? (
              <PaneFoot className="max-sm:hidden">J/K navigate · R reveal · C copy · Esc hide</PaneFoot>
            ) : null}
          </Pane>
        )}

        <p aria-live="polite" className="sr-only">
          {message}
        </p>

        <AddValueDialog
          target={filling ? target : null}
          secretKey={filling?.key ?? null}
          returnFocus={filling?.el}
          onAdded={setFocusKey}
          onClose={() => setFilling(null)}
        />
        <ImportSheet target={target} existing={versions} open={importOpen} onOpenChange={setImportOpen} />
        {copyOpen ? (
          <CopyFromDialog
            target={target}
            targetKeys={secrets.map((s) => s.key)}
            currentProject={currentProject}
            open
            onOpenChange={(o) => !o && setCopyOpen(false)}
          />
        ) : null}
        {fillOpen ? (
          <FillMissingSheet target={target} keys={list.missing} open onOpenChange={(o) => !o && setFillOpen(false)} />
        ) : null}
        {editing ? (
          <EditSecretDialog
            key={editing.key}
            target={target}
            secretKey={editing.key}
            version={editing.version}
            onClose={() => setEditing(null)}
          />
        ) : null}
        {deleting ? (
          <DeleteSecretDialog
            target={target}
            secretKey={deleting.key}
            version={deleting.version}
            onClose={() => setDeleting(null)}
            onDeleted={afterDelete}
          />
        ) : null}
        {history ? <VersionsSheet target={target} item={history} onClose={() => setHistory(null)} /> : null}
        {confirming ? (
          <ProofDialog
            title="Confirm it's you"
            description={`You opened ${LIMITS.revealsBeforeConfirm} different secrets in the last 24 hours. Confirm to open more for the next 30 minutes.`}
            action="Confirm"
            busy="Checking…"
            submit={confirmRevealsAction}
            onClose={(ok) => {
              setConfirming(false);
              for (const resolve of confirmed.current.splice(0)) resolve(ok);
            }}
          />
        ) : null}
        {deleteEnvOpen ? (
          <DeleteEnvDialog target={target} secretCount={secrets.length} onClose={() => setDeleteEnvOpen(false)} />
        ) : null}
      </Page>
    </WorkspaceContext.Provider>
  );
}
