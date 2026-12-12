"use server";

import type {
  EnvironmentCreateResponse,
  ProjectsListResponse,
  SecretBatchResponse,
  SecretCopyResponse,
  SecretRevealResponse,
  SecretsListResponse,
  SecretVersionsResponse,
  SecretWriteResponse,
} from "@hush/shared";
import { SLUG_RE } from "@hush/shared";
import { revalidatePath } from "next/cache";
import { type ActionResult, toActionError } from "@/lib/action-result";
import { apiFetch } from "@/lib/api";

function slug(s: string): string {
  if (!SLUG_RE.test(s)) throw new Error("invalid slug");
  return encodeURIComponent(s);
}

const projectPath = (org: string, project: string) => `/v1/orgs/${slug(org)}/projects/${slug(project)}`;
const envPath = (org: string, project: string, env: string) => `${projectPath(org, project)}/envs/${slug(env)}`;
const keyPath = (org: string, project: string, env: string, key: string) =>
  `${envPath(org, project, env)}/secrets/${encodeURIComponent(key)}`;

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export type EnvTarget = { org: string; project: string; env: string };

export async function createEnvAction(
  org: string,
  project: string,
  input: { slug: string; name: string },
): Promise<ActionResult<EnvironmentCreateResponse>> {
  const result = await run(() =>
    apiFetch<EnvironmentCreateResponse>(`${projectPath(org, project)}/envs`, {
      method: "POST",
      body: { slug: input.slug, name: input.name },
    }),
  );
  // These writes navigate away instead of refreshing. Drop preloaded project and environment lists.
  if (result.ok) revalidatePath(`/${org}`, "layout");
  return result;
}

export async function deleteEnvAction(t: EnvTarget, force: boolean): Promise<ActionResult<null>> {
  const result = await run(async () => {
    await apiFetch<undefined>(`${projectPath(t.org, t.project)}/envs/${slug(t.env)}${force ? "?force=true" : ""}`, {
      method: "DELETE",
    });
    return null;
  });
  // These writes navigate away instead of refreshing. Drop preloaded project and environment lists.
  if (result.ok) revalidatePath(`/${t.org}`, "layout");
  return result;
}

export async function listProjectsAction(org: string): Promise<ActionResult<ProjectsListResponse>> {
  return run(() => apiFetch<ProjectsListResponse>(`/v1/orgs/${slug(org)}/projects`));
}

/** Metadata only (keys, versions); never values. */
export async function listSecretsAction(t: EnvTarget): Promise<ActionResult<SecretsListResponse>> {
  return run(() => apiFetch<SecretsListResponse>(`${envPath(t.org, t.project, t.env)}/secrets`));
}

/**
 * Audited reveal. The value reaches the browser only as this action's return value
 * and lives in component state; it is never logged, cached or put in a URL.
 */
export async function revealSecretAction(t: EnvTarget, key: string): Promise<ActionResult<{ value: string }>> {
  return run(async () => {
    const res = await apiFetch<SecretRevealResponse>(keyPath(t.org, t.project, t.env, key));
    return { value: res.value };
  });
}

export async function putSecretAction(
  t: EnvTarget,
  key: string,
  value: string,
  ifMatch?: number,
): Promise<ActionResult<SecretWriteResponse>> {
  return run(() =>
    apiFetch<SecretWriteResponse>(keyPath(t.org, t.project, t.env, key), {
      method: "PUT",
      body: { value },
      ifMatch: ifMatch === undefined ? undefined : String(ifMatch),
    }),
  );
}

export async function deleteSecretAction(t: EnvTarget, key: string): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>(keyPath(t.org, t.project, t.env, key), { method: "DELETE" });
    return null;
  });
}

/** `createOnly`: the API answers 409 and writes nothing if any key already exists. */
export async function batchSecretsAction(
  t: EnvTarget,
  upsert: Record<string, string>,
  opts: { createOnly?: boolean } = {},
): Promise<ActionResult<SecretBatchResponse>> {
  return run(() =>
    apiFetch<SecretBatchResponse>(`${envPath(t.org, t.project, t.env)}/secrets/batch`, {
      method: "POST",
      body: opts.createOnly ? { upsert, createOnly: true } : { upsert },
    }),
  );
}

export async function copySecretsAction(
  t: EnvTarget,
  input: { fromProject: string; fromEnv: string; overwrite: boolean },
): Promise<ActionResult<SecretCopyResponse>> {
  return run(() =>
    apiFetch<SecretCopyResponse>(`${envPath(t.org, t.project, t.env)}/secrets/copy`, {
      method: "POST",
      body: input,
    }),
  );
}

export async function listVersionsAction(t: EnvTarget, key: string): Promise<ActionResult<SecretVersionsResponse>> {
  return run(() => apiFetch<SecretVersionsResponse>(`${keyPath(t.org, t.project, t.env, key)}/versions`));
}

export async function restoreSecretAction(
  t: EnvTarget,
  key: string,
  version: number,
): Promise<ActionResult<SecretWriteResponse>> {
  return run(() =>
    apiFetch<SecretWriteResponse>(`${keyPath(t.org, t.project, t.env, key)}/restore`, {
      method: "POST",
      body: { version },
    }),
  );
}
