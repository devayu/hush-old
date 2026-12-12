import type { ProjectsListResponse } from "@hush/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectsView } from "@/components/projects/projects-view";
import { apiFetch } from "@/lib/api";
import { load } from "@/lib/project";
import { loadOrgPage } from "@/lib/session";

export const metadata: Metadata = { title: "Projects · hush" };

export default async function ProjectsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const [org, data] = await loadOrgPage(slug, (orgSlug) =>
    load(() => apiFetch<ProjectsListResponse>(`/v1/orgs/${orgSlug}/projects`)),
  );
  if (!data) notFound();

  return <ProjectsView org={{ slug: org.slug, name: org.name }} projects={data.projects} />;
}
