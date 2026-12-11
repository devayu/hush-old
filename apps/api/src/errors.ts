import type { ErrorBody, ErrorCode, ErrorDetail } from "@quickie/shared";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetail[],
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function errorBody(
  code: ErrorCode,
  message: string,
  requestId: string,
  extra?: { details?: ErrorDetail[]; retryAfterSeconds?: number },
): ErrorBody {
  return {
    error: {
      code,
      message,
      requestId,
      ...(extra?.details ? { details: extra.details } : {}),
      ...(extra?.retryAfterSeconds !== undefined ? { retryAfterSeconds: extra.retryAfterSeconds } : {}),
    },
  };
}

export function errorResponse(
  c: Context,
  status: ContentfulStatusCode,
  code: ErrorCode,
  message: string,
  extra?: { details?: ErrorDetail[]; retryAfterSeconds?: number },
): Response {
  const requestId = (c.get("requestId") as string | undefined) ?? "";
  if (extra?.retryAfterSeconds !== undefined) {
    c.header("Retry-After", String(extra.retryAfterSeconds));
    c.header("X-Retry-After", String(extra.retryAfterSeconds));
  }
  return c.json(errorBody(code, message, requestId, extra), status);
}

export const notFound = () => new HttpError(404, "not_found", "Not found.");
