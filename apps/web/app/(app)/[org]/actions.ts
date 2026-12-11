"use server";

import type { ProjectDetailResponse, TokenCreateResponse } from "@quickie/shared";
import { SLUG_RE } from "@quickie/shared";
import { type ActionResult, toActionError } from "@/lib/action-result";
import { apiFetch } from "@/lib/api";

function orgPath(org: string): string {
  if (!SLUG_RE.test(org)) throw new Error("invalid org");
  return `/v1/orgs/${encodeURIComponent(org)}`;
}

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function createProjectAction(
  org: string,
  input: { slug: string; name: string },
): Promise<ActionResult<ProjectDetailResponse>> {
  return run(() =>
    apiFetch<ProjectDetailResponse>(`${orgPath(org)}/projects`, {
      method: "POST",
      body: { slug: input.slug, name: input.name },
    }),
  );
}

export type CreateTokenInput = {
  name: string;
  scope: "read" | "write";
  project: string | null;
  env: string | null;
  expiresInDays: number | null;
};

/** The plaintext token reaches the browser only as this action's return value, once. */
export async function createTokenAction(
  org: string,
  input: CreateTokenInput,
): Promise<ActionResult<TokenCreateResponse>> {
  const body: Record<string, unknown> = { name: input.name, scope: input.scope };
  if (input.project) body.project = input.project;
  if (input.project && input.env) body.env = input.env;
  if (input.expiresInDays !== null) body.expiresInDays = input.expiresInDays;
  return run(() => apiFetch<TokenCreateResponse>(`${orgPath(org)}/tokens`, { method: "POST", body }));
}

export async function revokeTokenAction(org: string, id: string): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>(`${orgPath(org)}/tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
    return null;
  });
}
