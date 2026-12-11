import type { ErrorCode, ErrorDetail } from "@quickie/shared";
import { ApiError } from "./api-core";

/** Serializable error returned from server actions (ApiError can't cross the boundary as a class). */
export type ActionError = {
  status: number;
  code: ErrorCode;
  message: string;
  details?: ErrorDetail[];
  retryAfterSeconds?: number;
};

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };

export function toActionError(e: unknown): ActionError {
  if (e instanceof ApiError) {
    return {
      status: e.status,
      code: e.code,
      message: e.message,
      details: e.details,
      retryAfterSeconds: e.retryAfterSeconds,
    };
  }
  return { status: 500, code: "internal", message: "Something went wrong." };
}

/** True for failures that mean "the API is not there": nothing was changed. */
export function isUnreachable(e: ActionError): boolean {
  return e.code === "api_unreachable" || (e.status >= 500 && e.code !== "kek_unavailable");
}

/** First validation message for a field path (`details[].path`), if any. */
export function detailFor(e: ActionError, path: string): string | undefined {
  return e.details?.find((d) => d.path === path || d.path.split(".")[0] === path)?.message;
}
