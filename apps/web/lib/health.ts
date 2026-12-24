import { read } from "./api-transport";

export type HealthStatus = "ok" | "degraded" | "down";

export type WebHealth = { status: HealthStatus; latencyMs: number; version: string | null };

/**
 * `ok` = 200 and ok:true; `degraded` = the API's 503 body; `down` = no answer from the API in `timeoutMs`, which
 * is longer than a new version takes to start. `latencyMs` is how long the answer took, without the waiting.
 */
export async function checkApiHealth(apiUrl: string, timeoutMs = 7000): Promise<WebHealth> {
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const { res, ms } = await read({ url: new URL(`${apiUrl}/healthz`), method: "GET", headers: {}, signal });
    const body = (await res.json().catch(() => null)) as { ok?: unknown; version?: unknown } | null;
    const version = typeof body?.version === "string" ? body.version : null;
    if (res.status === 200 && body?.ok === true) return { status: "ok", latencyMs: ms, version };
    if (res.status === 503 && body && typeof body.ok === "boolean")
      return { status: "degraded", latencyMs: ms, version };
    return { status: "down", latencyMs: ms, version };
  } catch {
    return { status: "down", latencyMs: timeoutMs, version: null };
  }
}
