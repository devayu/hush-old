import { type AuditListResponse, type ProjectsListResponse, SHARED_PROJECT } from "@hush/shared";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuditView } from "@/components/audit/audit-view";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { ApiError, apiFetch } from "@/lib/api";
import { loadOrgPage } from "@/lib/session";

export const metadata: Metadata = { title: "Audit log · hush" };

export default async function AuditPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const [org, [audit, projects]] = await loadOrgPage(slug, (orgSlug) => {
    const base = `/v1/orgs/${orgSlug}`;
    return Promise.allSettled([
      apiFetch<AuditListResponse>(`${base}/audit?limit=50`),
      apiFetch<ProjectsListResponse>(`${base}/projects`),
    ]);
  });

  if (audit.status === "rejected") {
    const e = audit.reason;
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    if (e instanceof ApiError && e.status === 403) {
      return (
        <>
          <PageHeader title="Audit log" />
          <EmptyState title="Audit log is hidden" body="Only organisation members with audit access can view events." />
        </>
      );
    }
    throw e;
  }
  if (projects.status === "rejected") {
    const e = projects.reason;
    if (e instanceof ApiError && e.status === 401) redirect("/login");
    throw e;
  }

  const projectOptions = [
    ...projects.value.projects.map((p) => ({ slug: p.slug, name: p.name })),
    { slug: SHARED_PROJECT, name: "Shared keys" },
  ];

  return <AuditView org={{ slug: org.slug, name: org.name }} initial={audit.value} projects={projectOptions} />;
}
