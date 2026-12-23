"use client";

import { useTheme } from "next-themes";
import * as React from "react";

type Turnstile = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT_MS = 20_000;

let script: Promise<Turnstile | null> | null = null;
function loadTurnstile(): Promise<Turnstile | null> {
  script ??= new Promise((resolve) => {
    const el = document.createElement("script");
    el.src = SCRIPT;
    el.async = true;
    el.onload = () => resolve(window.turnstile ?? null);
    el.onerror = () => {
      script = null;
      el.remove();
      resolve(null);
    };
    document.head.append(el);
  });
  return script;
}

export type BotCheckHandle = {
  /** The answer to send along. Waits for the check, and resolves null when it can't finish. */
  token: () => Promise<string | null>;
  reset: () => void;
};

/** Cloudflare Turnstile. Runs on its own and only shows itself when it wants the visitor to click. */
export function BotCheck({ siteKey, ref }: { siteKey: string; ref: React.Ref<BotCheckHandle> }) {
  const box = React.useRef<HTMLDivElement>(null);
  const widget = React.useRef<string | null>(null);
  const token = React.useRef<string | null>(null);
  const waiting = React.useRef<((token: string | null) => void)[]>([]);
  const dark = useTheme().resolvedTheme === "dark";
  const failed = React.useRef(false);
  const [attempt, setAttempt] = React.useState(0);
  const [shown, setShown] = React.useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` starts over after a failed load
  React.useEffect(() => {
    let gone = false;
    const settle = (value: string | null) => {
      token.current = value;
      for (const done of waiting.current.splice(0)) done(value);
    };
    void loadTurnstile().then((turnstile) => {
      if (gone || !box.current) return;
      if (!turnstile) return settle(null);
      widget.current = turnstile.render(box.current, {
        sitekey: siteKey,
        appearance: "interaction-only",
        size: "flexible",
        theme: dark ? "dark" : "light",
        callback: settle,
        "expired-callback": () => {
          token.current = null;
        },
        "error-callback": () => {
          failed.current = true;
          settle(null);
          return true;
        },
        "before-interactive-callback": () => setShown(true),
        "after-interactive-callback": () => setShown(false),
      });
    });
    return () => {
      gone = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
      token.current = null;
    };
  }, [siteKey, dark, attempt]);

  function reset() {
    token.current = null;
    failed.current = false;
    if (widget.current) window.turnstile?.reset(widget.current);
  }

  React.useImperativeHandle(ref, () => ({
    reset,
    token() {
      if (token.current) return Promise.resolve(token.current);
      if (!widget.current) setAttempt((n) => n + 1);
      else if (failed.current) reset();
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), WAIT_MS);
        waiting.current.push((value) => {
          clearTimeout(timer);
          resolve(value);
        });
      });
    },
  }));

  // Takes no room in the form, not even the gap, until it wants a click.
  return <div ref={box} className={shown ? undefined : "-mb-5"} />;
}
