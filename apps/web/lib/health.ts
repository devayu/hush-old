import { setTimeout } from "node:timers/promises";
import { isGatewayAnswer } from "./api-transport";

export type HealthStatus = "ok" | "degraded" | "down";

export type WebHealth = { status: HealthStatus; latencyMs: number; version: string | null };

const PAUSE_MS = 300;

/**
 * `ok` = 200 and ok:true; `degraded` = the API's 503 body; `down` = no answer from the API in `timeoutMs`, which
 * is longer than a new version takes to start. `latencyMs` is the time of the last question, without the waiting.
 */
export async function checkApiHealth(apiUrl: string, f: typeof fetch = fetch, timeoutMs = 7000): Promise<WebHealth> {
  const signal = AbortSignal.timeout(timeoutMs);
  for (;;) {
    const t0 = performance.now();
    const latency = () => Math.round(performance.now() - t0);
    try {
      const res = await f(`${apiUrl}/healthz`, { cache: "no-store", signal });
      const latencyMs = latency();
      if (!isGatewayAnswer(res)) {
        const body = (await res.json().catch(() => null)) as { ok?: unknown; version?: unknown } | null;
        const version = typeof body?.version === "string" ? body.version : null;
        if (res.status === 200 && body?.ok === true) return { status: "ok", latencyMs, version };
        if (res.status === 503 && body && typeof body.ok === "boolean")
          return { status: "degraded", latencyMs, version };
        return { status: "down", latencyMs, version };
      }
    } catch {
      // Asked again below while there is time.
    }
    if (!signal.aborted) await setTimeout(PAUSE_MS);
    if (signal.aborted) return { status: "down", latencyMs: latency(), version: null };
  }
}
