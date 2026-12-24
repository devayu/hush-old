"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import type { HealthStatus, WebHealth } from "@/lib/health";

type ClientHealth = { status: HealthStatus | "unknown"; latencyMs: number | null; version: string | null };

type Ctx = ClientHealth & { checking: boolean; recheck: () => Promise<void> };

const HealthContext = React.createContext<Ctx | null>(null);

const POLL_MS = 30_000;

/**
 * Polls `/api/health` every 30 s while the tab is visible, and immediately on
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

  const recheck = React.useCallback(async () => {
    setChecking(true);
    let next: ClientHealth;
    try {
      const res = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      const body = (await res.json()) as WebHealth;
      next = { status: body.status, latencyMs: body.latencyMs, version: body.version };
    } catch {
      next = { status: "down", latencyMs: null, version: null };
    }
    setHealth(next);
    setChecking(false);
    if (next.status === "ok" && degradedRef.current) router.refresh();
  }, [router]);

  React.useEffect(() => {
    void recheck();
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(() => void recheck(), POLL_MS);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void recheck();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [recheck]);

  const value = React.useMemo<Ctx>(() => ({ ...health, checking, recheck }), [health, checking, recheck]);
  return <HealthContext.Provider value={value}>{children}</HealthContext.Provider>;
}

export function useHealth(): Ctx {
  const ctx = React.useContext(HealthContext);
  if (!ctx) throw new Error("useHealth must be used inside HealthProvider");
  return ctx;
}
