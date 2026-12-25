"use server";

import type {
  VercelDeployResponse,
  VercelImportResponse,
  VercelLinkState,
  VercelPlanResponse,
  VercelProjectsResponse,
  VercelTarget,
} from "@hush/shared";
import { revalidatePath } from "next/cache";
import type { Proof } from "@/app/(app)/[org]/actions";
import type { ActionResult } from "@/lib/action-result";
import { apiFetch } from "@/lib/api";
import { apiSend, run, slug } from "@/lib/run-action";

/** The API waits for Vercel in these calls, more than once in some. */
const VERCEL_MS = 40_000;

const orgPath = (org: string) => `/v1/orgs/${slug(org)}/vercel`;
const projectPath = (org: string, project: string) => `/v1/orgs/${slug(org)}/projects/${slug(project)}/vercel`;

const send = (path: string, method: string, body?: unknown) => run(() => apiSend(path, { method, body }));

/** Answers with the address on vercel.com where the person approves hush. */
export async function connectVercelAction(org: string, proof: Proof): Promise<ActionResult<{ url: string }>> {
  return run(() => apiFetch<{ url: string }>(`${orgPath(org)}/connect`, { method: "POST", body: proof }));
}

export async function completeVercelAction(code: string, state: string): Promise<ActionResult<{ org: string }>> {
  return run(() =>
    apiFetch<{ org: string }>("/v1/vercel/complete", {
      method: "POST",
      body: { code, state },
      timeoutMs: VERCEL_MS,
    }),
  );
}

export async function disconnectVercelAction(org: string): Promise<ActionResult<null>> {
  return send(orgPath(org), "DELETE");
}

export async function setVercelAddNewAction(org: string, addNew: boolean): Promise<ActionResult<null>> {
  return send(orgPath(org), "PATCH", { addNew });
}

export async function syncVercelAction(org: string): Promise<ActionResult<null>> {
  return send(`${orgPath(org)}/sync`, "POST");
}

export async function listVercelProjectsAction(org: string): Promise<ActionResult<VercelProjectsResponse>> {
  return run(() => apiFetch<VercelProjectsResponse>(`${orgPath(org)}/projects`, { timeoutMs: VERCEL_MS }));
}

export async function importVercelAction(org: string, projects: string[]): Promise<ActionResult<VercelImportResponse>> {
  const result = await run(() =>
    apiFetch<VercelImportResponse>(`${orgPath(org)}/import`, {
      method: "POST",
      body: { projects },
      timeoutMs: VERCEL_MS,
    }),
  );
  // New projects show up in lists on other pages.
  revalidatePath(`/${org}`, "layout");
  return result;
}

export type VercelLinkInput = { vercelProject: string; targets: Record<VercelTarget, string | null> };

export async function planVercelLinkAction(
  org: string,
  project: string,
  input: VercelLinkInput,
): Promise<ActionResult<VercelPlanResponse>> {
  return run(() =>
    apiFetch<VercelPlanResponse>(projectPath(org, project), {
      method: "PUT",
      body: { ...input, dryRun: true },
      timeoutMs: VERCEL_MS,
    }),
  );
}

export async function linkVercelAction(
  org: string,
  project: string,
  input: VercelLinkInput,
): Promise<ActionResult<VercelLinkState>> {
  return run(() =>
    apiFetch<VercelLinkState>(projectPath(org, project), { method: "PUT", body: input, timeoutMs: VERCEL_MS }),
  );
}

/** Whether the live site already uses the values in Vercel. */
export async function checkVercelDeployAction(
  org: string,
  project: string,
): Promise<ActionResult<VercelDeployResponse>> {
  return run(() => apiFetch<VercelDeployResponse>(`${projectPath(org, project)}/deployment`, { timeoutMs: VERCEL_MS }));
}

export async function redeployVercelAction(org: string, project: string): Promise<ActionResult<VercelDeployResponse>> {
  return run(() =>
    apiFetch<VercelDeployResponse>(`${projectPath(org, project)}/redeploy`, { method: "POST", timeoutMs: VERCEL_MS }),
  );
}

export async function unlinkVercelAction(org: string, project: string): Promise<ActionResult<null>> {
  return send(projectPath(org, project), "DELETE");
}
