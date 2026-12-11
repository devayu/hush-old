import { type ErrorCode, isErrorBody, type MeResponse } from "@quickie/shared";
import pkg from "../package.json" with { type: "json" };
import { CliError, EXIT } from "./errors";

export const VERSION = pkg.version;

export class HttpFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "HttpFailure";
  }
}

type Opts = { method?: string; headers?: Record<string, string>; timeoutMs?: number };

/**
 * `fetch` with a 10 s timeout, `User-Agent: quickie-cli/<v>` and one retry on
 * network error for GET. Network failures surface as `api_unreachable`.
 */
export async function request(apiUrl: string, token: string, path: string, opts: Opts = {}): Promise<Response> {
  const method = opts.method ?? "GET";
  const attempt = () =>
    fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "user-agent": `quickie-cli/${VERSION}`,
        accept: "application/json",
        ...opts.headers,
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
  try {
    return await attempt();
  } catch (e) {
    if (method === "GET") {
      try {
        return await attempt();
      } catch {
        // fall through
      }
    }
    const reason = e instanceof Error && e.name === "TimeoutError" ? "timeout" : "connection failed";
    throw new HttpFailure(503, "api_unreachable", reason);
  }
}

/** Throws `HttpFailure` for any non-2xx/304 response, using our error body when present. */
export async function ensureOk(res: Response): Promise<Response> {
  if (res.ok || res.status === 304) return res;
  const body: unknown = await res.json().catch(() => null);
  if (isErrorBody(body)) throw new HttpFailure(res.status, body.error.code, body.error.message);
  if (res.status >= 500) throw new HttpFailure(res.status, "api_unreachable", `HTTP ${res.status}`);
  throw new HttpFailure(res.status, "internal", `HTTP ${res.status}`);
}

export async function getMe(apiUrl: string, token: string): Promise<MeResponse> {
  try {
    const res = await ensureOk(await request(apiUrl, token, "/v1/me"));
    return (await res.json()) as MeResponse;
  } catch (e) {
    throw toCliError(e);
  }
}

export function toCliError(e: unknown): Error {
  if (!(e instanceof HttpFailure)) return e instanceof Error ? e : new Error(String(e));
  if (e.status === 401 || e.status === 403) return new CliError(`${e.message} (${e.code})`, EXIT.auth);
  if (e.status === 404) return new CliError("not found: check the org, project and environment", EXIT.general);
  if (e.code === "api_unreachable" || e.status >= 500) {
    return new CliError(`API unreachable (${e.message})`, EXIT.network);
  }
  return new CliError(`${e.message} (${e.code})`, EXIT.general);
}
