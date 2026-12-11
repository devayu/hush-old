import type { MatrixResponse } from "@quickie/shared";
import type { Metadata } from "next";
import { ProjectNotFound } from "@/components/env/not-found-state";
import { MatrixView } from "@/components/matrix/matrix-view";
import { apiFetch } from "@/lib/api";
import { getProject, load, projectApiPath } from "@/lib/project";
import { requireOrg } from "@/lib/session";

type Params = { org: string; project: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { project } = await params;
  return { title: `${project} · quickie` };
}

/** `/[org]/[project]`: keys x environments comparison matrix. */
export default async function ProjectPage({ params }: { params: Promise<Params> }) {
  const { org: orgSlug, project: projectSlug } = await params;
  const { org } = await requireOrg(orgSlug);

  const [detail, matrix] = await Promise.all([
    getProject(org.slug, projectSlug),
    load(() => apiFetch<MatrixResponse>(`${projectApiPath(org.slug, projectSlug)}/matrix`)),
  ]);
  if (!detail || !matrix) return <ProjectNotFound org={org.slug} orgName={org.name} project={projectSlug} />;

  return (
    <MatrixView
      org={{ slug: org.slug, name: org.name }}
      project={{ slug: detail.project.slug, name: detail.project.name }}
      matrix={matrix}
    />
  );
}
