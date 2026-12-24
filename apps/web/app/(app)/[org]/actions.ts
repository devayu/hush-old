"use server";

import type {
  AuditGroup,
  AuditListResponse,
  PasskeyListResponse,
  ProjectDetailResponse,
  TokenCreateResponse,
  TokensRevokedResponse,
} from "@hush/shared";
import { SLUG_RE } from "@hush/shared";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { type ActionResult, toActionError } from "@/lib/action-result";
import { apiFetch } from "@/lib/api";
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@/lib/passkey";
import { SETUP_COOKIE } from "@/lib/setup";

/** What a signed-in user gives to confirm it is them. `useProof` collects it. */
export type Proof = { password?: string; code?: string; passkey?: Record<string, unknown> };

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
  const result = await run(() =>
    apiFetch<ProjectDetailResponse>(`${orgPath(org)}/projects`, {
      method: "POST",
      body: { slug: input.slug, name: input.name },
    }),
  );
  // These writes navigate away instead of refreshing. Drop preloaded project and environment lists.
  if (result.ok) revalidatePath(`/${org}`, "layout");
  return result;
}

/** Finished or skipped: stop offering the guided setup in this browser. It stays reachable from Tokens. */
export async function closeSetupAction(org: string): Promise<void> {
  orgPath(org);
  (await cookies()).set(SETUP_COOKIE, "1", {
    path: `/${org}`,
    maxAge: 60 * 60 * 24 * 365,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

export type CreateTokenInput = {
  name: string;
  scope: "read" | "write";
  project: string | null;
  env: string | null;
  expiresInDays: number | null;
  /** Wins over days. */
  expiresInHours?: number | null;
  alerts: boolean;
} & Proof;

/** The plaintext token reaches the browser only as this action's return value, once. */
export async function createTokenAction(
  org: string,
  input: CreateTokenInput,
): Promise<ActionResult<TokenCreateResponse>> {
  const body: Record<string, unknown> = {
    name: input.name,
    scope: input.scope,
    alerts: input.alerts,
    password: input.password,
    code: input.code,
    passkey: input.passkey,
  };
  if (input.project) body.project = input.project;
  if (input.project && input.env) body.env = input.env;
  if (input.expiresInDays !== null) body.expiresInDays = input.expiresInDays;
  if (input.expiresInHours) body.expiresInHours = input.expiresInHours;
  return run(() => apiFetch<TokenCreateResponse>(`${orgPath(org)}/tokens`, { method: "POST", body }));
}

export async function revokeTokenAction(org: string, id: string): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>(`${orgPath(org)}/tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
    return null;
  });
}

export async function setTokenAlertsAction(
  org: string,
  id: string,
  alerts: boolean,
  proof: Proof = {},
): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>(`${orgPath(org)}/tokens/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { ...proof, alerts },
    });
    return null;
  });
}

/** Lets this session open more secrets for a while. */
export async function confirmRevealsAction(proof: Proof): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>("/v1/me/confirm-reveals", { method: "POST", body: proof });
    return null;
  });
}

/** Revokes every active token the signed-in user owns, in all orgs. */
export async function revokeMyTokensAction(): Promise<ActionResult<TokensRevokedResponse>> {
  return run(() => apiFetch<TokensRevokedResponse>("/v1/me/tokens", { method: "DELETE" }));
}

/** Emails a confirmation code to a user who has neither a password nor an authenticator. */
export async function sendConfirmCodeAction(): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>("/v1/me/confirm-code", { method: "POST" });
    return null;
  });
}

export async function disconnectGithubAction(proof: Proof): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>("/v1/me/github/disconnect", { method: "POST", body: proof });
    return null;
  });
}

export async function listPasskeysAction(): Promise<ActionResult<PasskeyListResponse>> {
  return run(() => apiFetch<PasskeyListResponse>("/v1/me/passkeys"));
}

/** What the browser needs to confirm a change with one of the user's passkeys. */
export async function passkeyConfirmOptionsAction(): Promise<ActionResult<PublicKeyCredentialRequestOptionsJSON>> {
  return run(() =>
    apiFetch<PublicKeyCredentialRequestOptionsJSON>("/v1/me/passkeys/confirm-options", { method: "POST" }),
  );
}

export async function passkeyAddOptionsAction(
  proof: Proof,
): Promise<ActionResult<PublicKeyCredentialCreationOptionsJSON>> {
  return run(() =>
    apiFetch<PublicKeyCredentialCreationOptionsJSON>("/v1/me/passkeys/options", { method: "POST", body: proof }),
  );
}

export async function addPasskeyAction(response: Record<string, unknown>): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>("/v1/me/passkeys", { method: "POST", body: { response } });
    return null;
  });
}

export async function removePasskeyAction(id: string, proof: Proof): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>(`/v1/me/passkeys/${encodeURIComponent(id)}/remove`, { method: "POST", body: proof });
    return null;
  });
}

/** The account, its projects and secrets are gone when this resolves. */
export async function deleteAccountAction(proof: Proof): Promise<ActionResult<null>> {
  return run(async () => {
    await apiFetch<undefined>("/v1/me/delete", { method: "POST", body: proof });
    return null;
  });
}

export type AuditQueryInput = {
  project?: string | null;
  group?: AuditGroup | null;
  cursor?: string | null;
  limit?: number;
};

export async function listAuditEventsAction(
  org: string,
  input: AuditQueryInput = {},
): Promise<ActionResult<AuditListResponse>> {
  const qs = new URLSearchParams();
  if (input.project) qs.set("project", input.project);
  if (input.group) qs.set("group", input.group);
  if (input.cursor) qs.set("cursor", input.cursor);
  if (input.limit) qs.set("limit", String(input.limit));
  const suffix = qs.size > 0 ? `?${qs.toString()}` : "";
  return run(() => apiFetch<AuditListResponse>(`${orgPath(org)}/audit${suffix}`));
}
