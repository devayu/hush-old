import { type ErrorCode, type ErrorDetail, isErrorBody } from "@quickie/shared";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;
  readonly details?: ErrorDetail[];

  constructor(init: {
    status: number;
    code: ErrorCode;
    message: string;
    requestId?: string;
    retryAfterSeconds?: number;
    details?: ErrorDetail[];
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.details = init.details;
  }
}

export type ApiFetchDeps = {
  apiUrl: string;
  proxySecret: string;
  fetch: typeof fetch;
  timeoutMs: number;
};

export type ApiFetchInit = {
  method?: string;
  body?: unknown;
  /** Extra per-request headers (cookie, client IP, request id). */
  headers?: Record<string, string>;
};

export type ApiFetch = <T>(path: string, init?: ApiFetchInit) => Promise<T>;

const unreachable = (message: string) =>
  new ApiError({ status: 503, code: "api_unreachable", message: `The quickie API is not responding (${message}).` });

function retryAfterFrom(res: Response): number | undefined {
  const h = res.headers.get("retry-after") ?? res.headers.get("x-retry-after");
  if (!h) return undefined;
  const n = Number(h);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : undefined;
}

/**
 * Pure core of `apiFetch` (PLAN C2). Always `cache: "no-store"` with a timeout.
 * Network error, DNS failure, timeout, or a 502/503/504 without our JSON error
 * body becomes `ApiError { status: 503, code: "api_unreachable" }`.
 */
export function createApiFetch(deps: ApiFetchDeps): ApiFetch {
  return async function apiFetch<T>(path: string, init: ApiFetchInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      accept: "application/json",
      ...init.headers,
      "x-quickie-proxy-secret": deps.proxySecret,
    };
    let body: string | undefined;
    if (init.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.body);
    }

    let res: Response;
    try {
      res = await deps.fetch(`${deps.apiUrl}${path}`, {
        method: init.method ?? "GET",
        headers,
        body,
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(deps.timeoutMs),
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      throw unreachable(name === "TimeoutError" || name === "AbortError" ? "timeout" : "connection failed");
    }

    if (res.status === 204 || res.status === 304) return undefined as T;

    const text = await res.text().catch(() => "");
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (res.ok) return parsed as T;

    if (isErrorBody(parsed)) {
      const e = parsed.error;
      throw new ApiError({
        status: res.status,
        code: e.code,
        message: e.message,
        requestId: e.requestId || res.headers.get("x-request-id") || undefined,
        retryAfterSeconds: e.retryAfterSeconds ?? (res.status === 429 ? retryAfterFrom(res) : undefined),
        details: Array.isArray(e.details) ? e.details : undefined,
      });
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) throw unreachable(`HTTP ${res.status}`);
    if (res.status === 429) {
      throw new ApiError({
        status: 429,
        code: "rate_limited",
        message: "Too many requests.",
        retryAfterSeconds: retryAfterFrom(res),
      });
    }
    throw new ApiError({
      status: res.status,
      code: res.status === 401 ? "unauthenticated" : res.status === 404 ? "not_found" : "internal",
      message: `HTTP ${res.status}`,
      requestId: res.headers.get("x-request-id") ?? undefined,
    });
  };
}
