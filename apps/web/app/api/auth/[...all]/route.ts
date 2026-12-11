import { forwardAuth } from "@/lib/auth-proxy";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

function handle(req: Request): Promise<Response> {
  return forwardAuth(req, { ...serverEnv(), fetch });
}

export const GET = handle;
export const POST = handle;
