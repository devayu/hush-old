import type { ProjectsListResponse } from "@quickie/shared";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ProjectsView } from "@/components/projects/projects-view";
import { ApiError, apiFetch } from "@/lib/api";
import { requireOrg } from "@/lib/session";

export const metadata: Metadata = { title: "Projects · quickie" };

export default async function ProjectsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const { org } = await requireOrg(slug);

  let data: ProjectsListResponse;
  try {
    data = await apiFetch<ProjectsListResponse>(`/v1/orgs/${encodeURIComponent(org.slug)}/projects`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    if (e instanceof ApiError && e.status === 404) notFound();
    // api_unreachable, 5xx, kek_unavailable: error.tsx renders ApiErrorPanel inside the shell.
    throw e;
  }

  return <ProjectsView org={{ slug: org.slug, name: org.name }} projects={data.projects} />;
}
