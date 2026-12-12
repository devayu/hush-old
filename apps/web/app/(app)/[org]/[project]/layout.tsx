import type { ProjectsListResponse } from "@hush/shared";
import type { ReactNode } from "react";
import { ProjectDirectory } from "@/components/projects/project-directory";
import { apiFetch } from "@/lib/api";
import { requireOrg } from "@/lib/session";

export default async function ProjectLayout({
  params,
  children,
}: {
  params: Promise<{ org: string }>;
  children: ReactNode;
}) {
  const { org } = await requireOrg((await params).org);
  // A directory outage should never prevent an otherwise healthy project from opening.
  const list = await apiFetch<ProjectsListResponse>(`/v1/orgs/${encodeURIComponent(org.slug)}/projects`).catch(
    () => null,
  );
  const projects = list?.projects.map(({ name, slug }) => ({ name, slug })) ?? [];
  if (projects.length < 2) return <div>{children}</div>;
  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[216px_minmax(0,1fr)] lg:gap-9 xl:grid-cols-[244px_minmax(0,1fr)] xl:gap-12">
      <ProjectDirectory org={org.slug} projects={projects} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
