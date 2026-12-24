import { apiTransport } from "@/lib/api-transport";
import { serverEnv } from "@/lib/env";
import { checkApiHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

/** Public. `{ status, latencyMs, version }` from the API's /healthz with a 3 s timeout. */
export async function GET(): Promise<Response> {
  const body = await checkApiHealth(serverEnv().apiUrl, apiTransport);
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
