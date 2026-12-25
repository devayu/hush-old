"use client";

import { createSealOpener, LIMITS, sealContext } from "@hush/shared";
import * as React from "react";
import { type EnvTarget, revealSecretAction } from "@/app/(app)/[org]/[project]/actions";
import { confirmRevealsAction } from "@/app/(app)/[org]/actions";
import { useHealth } from "@/components/q/health-provider";
import { layerOpen } from "@/components/q/use-shortcut";
import { LEAVING } from "@/components/q/workspace-link";
import { ProofDialog } from "@/components/shell/proof-dialog";
import { isUnreachable } from "@/lib/action-result";

const REVEAL_MS = 30_000;

/**
 * masked -> loading -> (dissolving) -> revealed -> masked, plus error.
 * The value exists only inside `dissolving` / `revealed` and is dropped on hide.
 */
export type RevealState =
  | { s: "masked" }
  | { s: "loading" }
  | { s: "dissolving"; value: string }
  | { s: "revealed"; value: string; hidesAt: number }
  | { s: "error" };

type RevealScope = {
  /** Polite live region; never pass a value. */
  announce: (msg: string) => void;
  /** Bumped by Esc, Shift+R and tab-hidden: every row re-masks. */
  hideSignal: number;
  /** Asks the user to confirm it is them. False when they cancel. */
  confirm: () => Promise<boolean>;
};

type WorkspaceCtx = RevealScope & { target: EnvTarget };

/** The user closed the confirm dialog. Not an error. */
export class RevealCancelled extends Error {}

export const WorkspaceContext = React.createContext<WorkspaceCtx | null>(null);

export function useWorkspace(): WorkspaceCtx {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) throw new Error("WorkspaceContext missing");
  return ctx;
}

/**
 * What the values on one page share: one confirm dialog, one live region, and hiding together. They hide on Esc, when
 * the tab is hidden, and as soon as another page is asked for, since this one stays until that is ready.
 */
export function useRevealScope(): RevealScope & { hideAll: () => void; node: React.ReactNode } {
  const [hideSignal, setHideSignal] = React.useState(0);
  const [message, setMessage] = React.useState("");
  const [confirming, setConfirming] = React.useState(false);
  const waiting = React.useRef<((ok: boolean) => void)[]>([]);

  const announce = React.useCallback((msg: string) => {
    setMessage("");
    requestAnimationFrame(() => setMessage(msg));
  }, []);
  const hideAll = React.useCallback(() => setHideSignal((n) => n + 1), []);
  // Rows that hit the limit together share one dialog.
  const confirm = React.useCallback(() => {
    setConfirming(true);
    return new Promise<boolean>((resolve) => waiting.current.push(resolve));
  }, []);

  React.useEffect(() => {
    const onVis = () => document.visibilityState === "hidden" && hideAll();
    // Not while a dialog or an edit takes the key for itself.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !layerOpen()) hideAll();
    };
    document.addEventListener("visibilitychange", onVis);
    document.addEventListener("keydown", onKey);
    document.addEventListener(LEAVING, hideAll);
    window.addEventListener("popstate", hideAll);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener(LEAVING, hideAll);
      window.removeEventListener("popstate", hideAll);
    };
  }, [hideAll]);

  const node = (
    <>
      <p aria-live="polite" className="sr-only">
        {message}
      </p>
      {confirming ? (
        <ProofDialog
          title="Confirm it's you"
          description={`You can then open secrets for ${LIMITS.revealMinutes} minutes in this browser.`}
          action="Confirm"
          busy="Checking…"
          submit={confirmRevealsAction}
          onClose={(ok) => {
            setConfirming(false);
            for (const resolve of waiting.current.splice(0)) resolve(ok);
          }}
        />
      ) : null}
    </>
  );
  return { announce, hideSignal, confirm, hideAll, node };
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useReveal(key: string) {
  const { target, announce, hideSignal, confirm } = useWorkspace();
  const { recheck } = useHealth();
  const [state, setState] = React.useState<RevealState>({ s: "masked" });
  const [now, setNow] = React.useState(() => Date.now());
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const req = React.useRef(0);
  const confirming = React.useRef(false);

  const hide = React.useCallback(() => {
    const cur = stateRef.current.s;
    req.current++;
    if (cur === "masked") return;
    setState({ s: "masked" });
    if (cur === "revealed" || cur === "dissolving") announce(`${key} hidden`);
  }, [announce, key]);

  const show = React.useCallback(
    (value: string) => {
      announce(`${key} visible, hides in 30 seconds`);
      setNow(Date.now());
      if (prefersReducedMotion()) setState({ s: "revealed", value, hidesAt: Date.now() + REVEAL_MS });
      else setState({ s: "dissolving", value });
    },
    [announce, key],
  );

  /** Fetch through the audited server action. */
  const fetchValue = React.useCallback(async (): Promise<string> => {
    // Made for this one value. The locked answer only opens in this tab.
    const box = await createSealOpener();
    let r = await revealSecretAction(target, key, box.publicKey);
    if (!r.ok && r.error.code === "confirm_required") {
      confirming.current = true;
      const confirmed = await confirm();
      confirming.current = false;
      if (!confirmed) throw new RevealCancelled();
      r = await revealSecretAction(target, key, box.publicKey);
    }
    if (r.ok) return box.open(r.data.sealed, sealContext({ ...target, key }));
    if (r.error.status === 401) {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    } else if (isUnreachable(r.error) || r.error.code === "kek_unavailable") void recheck();
    throw new Error("reveal failed");
  }, [target, key, recheck, confirm]);

  const reveal = React.useCallback(async () => {
    const id = ++req.current;
    setState({ s: "loading" });
    try {
      const value = await fetchValue();
      if (id === req.current) show(value);
    } catch (e) {
      if (id === req.current) setState({ s: e instanceof RevealCancelled ? "masked" : "error" });
    }
  }, [fetchValue, show]);

  const toggle = React.useCallback(() => {
    const cur = stateRef.current.s;
    if (cur === "revealed" || cur === "dissolving" || cur === "loading") hide();
    else void reveal();
  }, [hide, reveal]);

  const onDissolved = React.useCallback(() => {
    setState((s) => (s.s === "dissolving" ? { s: "revealed", value: s.value, hidesAt: Date.now() + REVEAL_MS } : s));
    setNow(Date.now());
  }, []);

  /** For Copy: reuse a value already on screen, else fetch (audited) without rendering it. */
  const getValue = React.useCallback(async (): Promise<string> => {
    const cur = stateRef.current;
    if (cur.s === "revealed" || cur.s === "dissolving") return cur.value;
    return fetchValue();
  }, [fetchValue]);

  // Countdown and auto-hide.
  React.useEffect(() => {
    if (state.s !== "revealed") return;
    const tick = () => {
      const t = Date.now();
      if (t >= state.hidesAt) hide();
      else setNow(t);
    };
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [state, hide]);

  // Esc, Shift+R, tab hidden.
  const firstSignal = React.useRef(hideSignal);
  React.useEffect(() => {
    // Leaving the tab for a code must not drop the value being waited for.
    if (hideSignal !== firstSignal.current && !confirming.current) hide();
  }, [hideSignal, hide]);

  const secondsLeft = state.s === "revealed" ? Math.max(0, Math.ceil((state.hidesAt - now) / 1000)) : 30;
  return { state, toggle, reveal, hide, onDissolved, getValue, secondsLeft };
}

/** Writes a value fetched on demand to the clipboard, keeping the user gesture where the browser needs it. */
export async function copyToClipboard(getValue: () => Promise<string>): Promise<void> {
  const value = getValue();
  const ClipboardItemCtor = typeof window !== "undefined" ? window.ClipboardItem : undefined;
  if (ClipboardItemCtor && navigator.clipboard?.write) {
    // Safari only honours the gesture if the write starts synchronously with a pending blob.
    try {
      const blob = value.then((v) => new Blob([v], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItemCtor({ "text/plain": blob })]);
      return;
    } catch {
      // Fall through: a fetch failure rethrows below; otherwise try writeText.
    }
  }
  await navigator.clipboard.writeText(await value);
}
