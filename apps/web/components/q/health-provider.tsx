"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import type { HealthStatus, WebHealth } from "@/lib/health";

type ClientHealth = { status: HealthStatus | "unknown"; latencyMs: number | null; version: string | null };

type Ctx = ClientHealth & { checking: boolean; recheck: () => Promise<void> };

const HealthContext = React.createContext<Ctx | null>(null);

const POLL_MS = 30_000;
/** While something is wrong, so pages open again soon after it is fixed. */
const POLL_TROUBLE_MS = 3_000;

/**
 * Polls `/api/health` every 30 s (3 s while it is not ok) while the tab is visible, and immediately on
 * mount, on becoming visible, and when `recheck()` is called. When the API
 * comes back after the server rendered a degraded shell, refreshes the route.
 */
export function HealthProvider({
  initialStatus,
  children,
}: {
  /** What the server saw while rendering the shell; `null` when `/v1/me` succeeded. */
  initialStatus: "down" | "degraded" | null;
  children: React.ReactNode;
}) {
  const initialDegraded = initialStatus !== null;
  const router = useRouter();
  const [health, setHealth] = React.useState<ClientHealth>({
    status: initialStatus ?? "unknown",
    latencyMs: null,
    version: null,
  });
  const [checking, setChecking] = React.useState(false);
  const degradedRef = React.useRef(initialDegraded);
  degradedRef.current = initialDegraded;

  const last = React.useRef(0);
  const check = React.useCallback(async () => {
    const id = ++last.current;
    let next: ClientHealth;
    try {
      const res = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      const body = (await res.json()) as WebHealth;
      next = { status: body.status, latencyMs: body.latencyMs, version: body.version };
    } catch {
      next = { status: "down", latencyMs: null, version: null };
    }
    // A check that waited for an answer can end after a newer one.
    if (id !== last.current) return;
    setHealth(next);
    if (next.status === "ok" && degradedRef.current) router.refresh();
  }, [router]);

  /** Asked for by a person, so the button says that it is busy. */
  const recheck = React.useCallback(async () => {
    setChecking(true);
    await check();
    setChecking(false);
  }, [check]);

  const trouble = health.status === "down" || health.status === "degraded";
  React.useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [check]);

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const next = () => {
      timer = setTimeout(
        async () => {
          // One at a time: during an outage a check takes longer than the pause.
          if (document.visibilityState === "visible") await check();
          if (!stopped) next();
        },
        trouble ? POLL_TROUBLE_MS : POLL_MS,
      );
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [check, trouble]);

  const value = React.useMemo<Ctx>(() => ({ ...health, checking, recheck }), [health, checking, recheck]);
  return <HealthContext.Provider value={value}>{children}</HealthContext.Provider>;
}

export function useHealth(): Ctx {
  const ctx = React.useContext(HealthContext);
  if (!ctx) throw new Error("useHealth must be used inside HealthProvider");
  return ctx;
}
