import "server-only";
import { SLUG_RE } from "@hush/shared";
import type { ActionError, ActionResult } from "./action-result";
import { ApiError, apiFetch } from "./api";

function toActionError(e: unknown): ActionError {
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

/** Next.js hides what a server action throws, so actions return their failures instead. */
export async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** For endpoints that answer with an empty body. */
export async function apiSend(path: string, init: { method: string; body?: unknown }): Promise<null> {
  await apiFetch<undefined>(path, init);
  return null;
}

/** Checks a slug from the browser before it becomes part of an API path. */
export function slug(s: string): string {
  if (!SLUG_RE.test(s)) throw new Error("invalid slug");
  return encodeURIComponent(s);
}
