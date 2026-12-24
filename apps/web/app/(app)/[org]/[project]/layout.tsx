import type { ProjectsListResponse } from "@hush/shared";
import type { ReactNode } from "react";
import { ProjectDirectory } from "@/components/projects/project-directory";
import { Page } from "@/components/q/page";
import { apiFetch } from "@/lib/api";
import { loadOrgPage } from "@/lib/session";

export default async function ProjectLayout({
  params,
  children,
}: {
  params: Promise<{ org: string }>;
  children: ReactNode;
}) {
  // A directory outage should never prevent an otherwise healthy project from opening.
  const [org, list] = await loadOrgPage((await params).org, (slug) =>
    apiFetch<ProjectsListResponse>(`/v1/orgs/${slug}/projects`).catch(() => null),
  );
  const projects = list?.projects.map(({ name, slug }) => ({ name, slug })) ?? [];
  if (projects.length < 2) return <Page fit>{children}</Page>;
  return (
    <Page
      fit
      className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-8 fit:grid fit:grid-rows-[minmax(0,1fr)] xl:grid-cols-[236px_minmax(0,1fr)] xl:gap-10"
    >
      <ProjectDirectory org={org.slug} projects={projects} />
      <Page fit>{children}</Page>
    </Page>
  );
}
