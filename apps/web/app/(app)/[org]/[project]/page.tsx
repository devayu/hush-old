import { type MatrixResponse, SLUG_RE } from "@hush/shared";
import type { Metadata } from "next";
import { ProjectNotFound } from "@/components/env/not-found-state";
import { MatrixView } from "@/components/matrix/matrix-view";
import { VercelLine } from "@/components/vercel/vercel-line";
import { apiFetch } from "@/lib/api";
import { getAuthConfig } from "@/lib/auth-config";
import { getProject, load, projectApiPath } from "@/lib/project";
import { loadOrgPage } from "@/lib/session";

type Params = { org: string; project: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { project } = await params;
  return { title: `${project} · hush` };
}

/** `/[org]/[project]`: keys x environments comparison matrix. */
export default async function ProjectPage({ params }: { params: Promise<Params> }) {
  const { org: orgSlug, project: projectSlug } = await params;
  const config = await getAuthConfig();
  const [org, [detail, matrix]] = await loadOrgPage(orgSlug, (slug) =>
    Promise.all([
      getProject(slug, projectSlug),
      SLUG_RE.test(projectSlug)
        ? load(() => apiFetch<MatrixResponse>(`${projectApiPath(slug, projectSlug)}/matrix`))
        : null,
    ]),
  );
  if (!detail || !matrix) return <ProjectNotFound org={org.slug} orgName={org.name} project={projectSlug} />;

  return (
    <MatrixView
      org={{ slug: org.slug, name: org.name }}
      project={{ slug: detail.project.slug, name: detail.project.name }}
      matrix={matrix}
      vercel={
        config.vercel ? (
          <VercelLine
            org={org.slug}
            project={detail.project.slug}
            link={detail.vercel}
            canManage={org.role === "owner" || org.role === "admin"}
          />
        ) : null
      }
    />
  );
}
