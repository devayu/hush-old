import type { ProjectsListResponse, VercelStatusResponse } from "@hush/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VercelView } from "@/components/vercel/vercel-view";
import { apiFetch } from "@/lib/api";
import { getAuthConfig } from "@/lib/auth-config";
import { load } from "@/lib/project";
import { loadOrgPage } from "@/lib/session";

export const metadata: Metadata = { title: "Vercel · hush" };

/** `/[org]/vercel`: which projects send their secrets to Vercel. `?link=slug` opens the form for one of them. */
export default async function VercelPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ link?: string | string[] }>;
}) {
  const [{ org: slug }, search, config] = await Promise.all([params, searchParams, getAuthConfig()]);
  if (!config.vercel) notFound();
  const [org, [status, list]] = await loadOrgPage(slug, (orgSlug) =>
    Promise.all([
      load(() => apiFetch<VercelStatusResponse>(`/v1/orgs/${orgSlug}/vercel`)),
      load(() => apiFetch<ProjectsListResponse>(`/v1/orgs/${orgSlug}/projects`)),
    ]),
  );
  if (!status || !list) notFound();
  const projects = list.projects.map((p) => ({
    slug: p.slug,
    envs: [...p.envs].sort((a, b) => a.position - b.position).map((e) => e.slug),
  }));
  return (
    <VercelView
      org={org.slug}
      canManage={org.role === "owner" || org.role === "admin"}
      status={status}
      projects={projects}
      openLink={typeof search.link === "string" ? search.link : null}
    />
  );
}
