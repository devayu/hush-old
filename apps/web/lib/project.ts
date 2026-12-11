import "server-only";
import { type ProjectDetailResponse, SLUG_RE } from "@quickie/shared";
import { redirect } from "next/navigation";
import { cache } from "react";
import { ApiError, apiFetch } from "./api";

export function projectApiPath(org: string, project: string): string {
  return `/v1/orgs/${encodeURIComponent(org)}/projects/${encodeURIComponent(project)}`;
}

/**
 * `GET /v1/orgs/:org/projects/:project`, deduplicated per request. Returns null for
 * an unknown project (the page renders its own not-found state); 401 -> /login;
 * unreachable / 5xx / locked throw to the segment's error.tsx.
 */
export const getProject = cache(async (org: string, project: string): Promise<ProjectDetailResponse | null> => {
  if (!SLUG_RE.test(project)) return null;
  try {
    return await apiFetch<ProjectDetailResponse>(projectApiPath(org, project));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
});

/** Shared loader handling for any other read on these pages. */
export async function load<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
