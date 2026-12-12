import type { ProjectsListResponse, TokensListResponse } from "@hush/shared";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { TokensView } from "@/components/tokens/tokens-view";
import { ApiError, apiFetch } from "@/lib/api";
import { serverEnv } from "@/lib/env";
import { loadOrgPage } from "@/lib/session";

export const metadata: Metadata = { title: "API tokens · hush" };

export default async function TokensPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const [org, [tokens, projects]] = await loadOrgPage(slug, (orgSlug) => {
    const base = `/v1/orgs/${orgSlug}`;
    return Promise.allSettled([
      apiFetch<TokensListResponse>(`${base}/tokens`),
      apiFetch<ProjectsListResponse>(`${base}/projects`),
    ]);
  });

  if (tokens.status === "rejected") {
    const e = tokens.reason;
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    if (e instanceof ApiError && e.status === 403) {
      return (
        <>
          <PageHeader title="API tokens" />
          <EmptyState title="Tokens are hidden" body="Only unrestricted read and write sessions can manage tokens." />
        </>
      );
    }
    // Unreachable, 5xx, locked, or a missing route (404): error.tsx renders ApiErrorPanel.
    throw e;
  }
  if (projects.status === "rejected") {
    const e = projects.reason;
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    throw e;
  }

  const projectOptions = projects.value.projects.map((p) => ({
    slug: p.slug,
    name: p.name,
    envs: [...p.envs].sort((a, b) => a.position - b.position).map((e) => ({ slug: e.slug, name: e.name })),
  }));

  return (
    <TokensView
      apiUrl={new URL(serverEnv().apiUrl).origin}
      org={{ slug: org.slug, name: org.name }}
      tokens={tokens.value.tokens}
      projects={projectOptions}
    />
  );
}
