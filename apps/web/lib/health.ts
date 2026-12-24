export type HealthStatus = "ok" | "degraded" | "down";

export type WebHealth = { status: HealthStatus; latencyMs: number; version: string | null };

/** `ok` = 200 and ok:true; `degraded` = the API's 503 body; `down` = network error or timeout. */
export async function checkApiHealth(apiUrl: string, f: typeof fetch = fetch, timeoutMs = 5000): Promise<WebHealth> {
  const t0 = performance.now();
  try {
    const res = await f(`${apiUrl}/healthz`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    const latencyMs = Math.round(performance.now() - t0);
    const body = (await res.json().catch(() => null)) as { ok?: unknown; version?: unknown } | null;
    const version = typeof body?.version === "string" ? body.version : null;
    if (res.status === 200 && body?.ok === true) return { status: "ok", latencyMs, version };
    if (res.status === 503 && body && typeof body.ok === "boolean") return { status: "degraded", latencyMs, version };
    return { status: "down", latencyMs, version };
  } catch {
    return { status: "down", latencyMs: Math.round(performance.now() - t0), version: null };
  }
}
