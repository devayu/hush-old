import { type KeyRequestsResponse, type SecretsListResponse, SLUG_RE } from "@hush/shared";
import type { Metadata } from "next";
import { EnvTabs } from "@/components/env/env-tabs";
import { EnvNotFound, ProjectNotFound } from "@/components/env/not-found-state";
import { PageHeader } from "@/components/q/page-header";
import { SecretsWorkspace, type WorkspaceIntent } from "@/components/secrets/secrets-workspace";
import { VercelLine } from "@/components/vercel/vercel-line";
import { apiFetch } from "@/lib/api";
import { getAuthConfig } from "@/lib/auth-config";
import { getProject, load, projectApiPath } from "@/lib/project";
import { loadOrgPage } from "@/lib/session";

type Params = { org: string; project: string; env: string };
type Search = { [key: string]: string | string[] | undefined };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { project, env } = await params;
  return { title: `${env} · ${project} · hush` };
}

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** `/[org]/[project]/[env]`: the secrets workspace. */
export default async function EnvPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Search>;
}) {
  const [{ org: orgSlug, project: projectSlug, env: envSlug }, search, config] = await Promise.all([
    params,
    searchParams,
    getAuthConfig(),
  ]);
  const [org, [detail, list, asked]] = await loadOrgPage(orgSlug, (slug) =>
    Promise.all([
      getProject(slug, projectSlug),
      SLUG_RE.test(projectSlug) && SLUG_RE.test(envSlug)
        ? load(() => apiFetch<SecretsListResponse>(`${projectApiPath(slug, projectSlug)}/envs/${envSlug}/secrets`))
        : null,
      SLUG_RE.test(projectSlug) && SLUG_RE.test(envSlug)
        ? load(() => apiFetch<KeyRequestsResponse>(`${projectApiPath(slug, projectSlug)}/envs/${envSlug}/key-requests`))
        : null,
    ]),
  );
  if (!detail) return <ProjectNotFound org={org.slug} orgName={org.name} project={projectSlug} />;
  const envs = detail.environments.map((e) => ({ slug: e.slug, name: e.name, position: e.position }));
  const env = detail.environments.find((e) => e.slug === envSlug);

  if (!env) {
    return (
      <>
        <PageHeader title={detail.project.name} />
        <EnvTabs org={org.slug} project={detail.project.slug} envs={envs} active={null} />
        <EnvNotFound org={org.slug} project={detail.project.slug} env={envSlug} />
      </>
    );
  }

  if (!list) {
    return (
      <>
        <PageHeader title={detail.project.name} />
        <EnvNotFound org={org.slug} project={detail.project.slug} env={envSlug} />
      </>
    );
  }

  const intent: WorkspaceIntent = {
    focusKey: first(search.key),
    openNew: first(search.new) === "1",
    openImport: first(search.import) === "1",
  };

  return (
    <SecretsWorkspace
      key={env.slug}
      org={{ slug: org.slug, name: org.name }}
      project={{ slug: detail.project.slug, name: detail.project.name }}
      envs={envs}
      env={{ slug: env.slug, name: env.name }}
      list={list}
      requests={asked?.requests ?? []}
      intent={intent}
      vercel={
        config.vercel ? (
          <VercelLine
            org={org.slug}
            project={detail.project.slug}
            env={env.slug}
            link={detail.vercel}
            canManage={org.role === "owner" || org.role === "admin"}
          />
        ) : null
      }
    />
  );
}
