"use server";

import {
  type EnvironmentCreateResponse,
  type KeyRequestCreated,
  type LinkSecretsResponse,
  type ProjectsListResponse,
  type SealedRevealResponse,
  type SealKeyResponse,
  type SecretBatchResponse,
  type SecretCopyResponse,
  type SecretsListResponse,
  type SecretVersionsResponse,
  type SecretWriteResponse,
  SHARED_PROJECT,
  type SharedKeysResponse,
  type SharedSource,
} from "@hush/shared";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { apiFetch } from "@/lib/api";
import { apiSend, run, slug } from "@/lib/run-action";

const projectPath = (org: string, project: string) =>
  `/v1/orgs/${slug(org)}/projects/${project === SHARED_PROJECT ? project : slug(project)}`;
const envPath = (org: string, project: string, env: string) => `${projectPath(org, project)}/envs/${slug(env)}`;
const keyPath = (org: string, project: string, env: string, key: string) =>
  `${envPath(org, project, env)}/secrets/${encodeURIComponent(key)}`;

/** For writes that navigate away instead of refreshing. */
const dropPreloadedLists = (org: string) => revalidatePath(`/${org}`, "layout");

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
  if (result.ok) dropPreloadedLists(org);
  return result;
}

export async function deleteEnvAction(t: EnvTarget, force: boolean): Promise<ActionResult<null>> {
  const result = await run(() =>
    apiSend(`${envPath(t.org, t.project, t.env)}${force ? "?force=true" : ""}`, {
      method: "DELETE",
    }),
  );
  if (result.ok) dropPreloadedLists(t.org);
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
 * Audited reveal. The value comes back locked to `publicKey`, whose other half stays in the browser tab, so
 * this server only passes on what it cannot read. It is never logged, cached or put in a URL.
 */
export async function revealSecretAction(
  t: EnvTarget,
  key: string,
  publicKey: string,
): Promise<ActionResult<{ sealed: string }>> {
  return run(async () => {
    const res = await apiFetch<SealedRevealResponse>(keyPath(t.org, t.project, t.env, key), {
      sealKey: publicKey,
    });
    return { sealed: res.sealed };
  });
}

/** The key the browser locks new values to. Saves go through `lib/save-secrets.ts`. */
export async function sealKeyAction(): Promise<ActionResult<SealKeyResponse>> {
  return run(() => apiFetch<SealKeyResponse>("/v1/seal-key"));
}

export async function putSecretAction(
  t: EnvTarget,
  key: string,
  sealed: string,
  ifMatch?: number,
): Promise<ActionResult<SecretWriteResponse>> {
  return run(() =>
    apiFetch<SecretWriteResponse>(keyPath(t.org, t.project, t.env, key), {
      method: "PUT",
      body: { sealed },
      ifMatch: ifMatch === undefined ? undefined : String(ifMatch),
    }),
  );
}

export async function deleteSecretAction(t: EnvTarget, key: string): Promise<ActionResult<null>> {
  return run(() => apiSend(keyPath(t.org, t.project, t.env, key), { method: "DELETE" }));
}

/** The box is in an object because Next.js refuses a bare text argument near 1 MB. */
export async function batchSecretsAction(
  t: EnvTarget,
  box: { sealed: string },
): Promise<ActionResult<SecretBatchResponse>> {
  return run(() =>
    apiFetch<SecretBatchResponse>(`${envPath(t.org, t.project, t.env)}/secrets/batch`, {
      method: "POST",
      body: { sealed: box.sealed },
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

/** The answer holds the link. It is shown once and can't be read again. */
export async function askKeysAction(t: EnvTarget, keys: string[]): Promise<ActionResult<KeyRequestCreated>> {
  return run(() =>
    apiFetch<KeyRequestCreated>(`${envPath(t.org, t.project, t.env)}/key-requests`, { method: "POST", body: { keys } }),
  );
}

export async function cancelKeyRequestAction(t: EnvTarget, id: string): Promise<ActionResult<null>> {
  return run(() =>
    apiSend(`${envPath(t.org, t.project, t.env)}/key-requests/${encodeURIComponent(id)}`, { method: "DELETE" }),
  );
}

/** Names, versions and where each one is used; never values. */
export async function listSharedKeysAction(org: string): Promise<ActionResult<SharedKeysResponse>> {
  return run(() => apiFetch<SharedKeysResponse>(`/v1/orgs/${slug(org)}/shared`));
}

export async function linkSecretsAction(
  t: EnvTarget,
  links: { key: string; shared: SharedSource }[],
  replace: boolean,
): Promise<ActionResult<LinkSecretsResponse>> {
  return run(() =>
    apiFetch<LinkSecretsResponse>(`${envPath(t.org, t.project, t.env)}/links`, {
      method: "POST",
      body: { links, replace },
    }),
  );
}

/** The key keeps the value it has now. */
export async function unlinkSecretAction(t: EnvTarget, key: string): Promise<ActionResult<SecretWriteResponse>> {
  return run(() =>
    apiFetch<SecretWriteResponse>(`${envPath(t.org, t.project, t.env)}/links/${encodeURIComponent(key)}`, {
      method: "DELETE",
    }),
  );
}
