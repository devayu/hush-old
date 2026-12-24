import { askOnce } from "@/lib/api-transport";
import { serverEnv } from "@/lib/env";
import { checkApiHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

/** Public. `{ status, latencyMs, version }` from the API's /healthz; `down` after 7 s without an answer. */
export async function GET(): Promise<Response> {
  const body = await checkApiHealth(serverEnv().apiUrl, askOnce);
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
