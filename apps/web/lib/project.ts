import "server-only";
import { type ProjectDetailResponse, SLUG_RE } from "@hush/shared";
import { redirect } from "next/navigation";
import { cache } from "react";
import { ApiError, apiFetch } from "./api";

export function projectApiPath(org: string, project: string): string {
  return `/v1/orgs/${encodeURIComponent(org)}/projects/${encodeURIComponent(project)}`;
}

/** For reads on a page: 401 goes to /login, 404 gives null, anything else throws to the segment's error.tsx. */
export async function load<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

/** Deduplicated per request. Null for an unknown project; the page renders its own not-found state. */
export const getProject = cache(async (org: string, project: string) =>
  SLUG_RE.test(project) ? load(() => apiFetch<ProjectDetailResponse>(projectApiPath(org, project))) : null,
);
