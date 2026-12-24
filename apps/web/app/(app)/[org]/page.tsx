import type { ProjectsListResponse, TokensListResponse } from "@hush/shared";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ProjectsView } from "@/components/projects/projects-view";
import { SetupView } from "@/components/setup/setup-view";
import { apiFetch } from "@/lib/api";
import { getAuthConfig } from "@/lib/auth-config";
import { serverEnv } from "@/lib/env";
import { load } from "@/lib/project";
import { loadOrgPage } from "@/lib/session";
import { defaultProject, SETUP_COOKIE, setupProgress, setupProject, usableTokens } from "@/lib/setup";

type Props = { params: Promise<{ org: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return { title: "setup" in (await searchParams) ? "Set up hush" : "Projects · hush" };
}

/** The project list. `?setup` shows the guided setup here, because any `/[org]/<name>` could be a project. */
export default async function ProjectsPage({ params, searchParams }: Props) {
  const [{ org: slug }, query, jar] = await Promise.all([params, searchParams, cookies()]);
  const open = "setup" in query;
  const offer = !jar.has(SETUP_COOKIE);
  const [org, [data, tokens]] = await loadOrgPage(slug, (orgSlug) =>
    Promise.all([
      load(() => apiFetch<ProjectsListResponse>(`/v1/orgs/${orgSlug}/projects`)),
      // Only the setup needs these. Without them the project list still works.
      open || offer ? apiFetch<TokensListResponse>(`/v1/orgs/${orgSlug}/tokens`).catch(() => null) : null,
    ]),
  );
  if (!data) notFound();

  if (open) {
    return (
      <SetupView
        org={org.slug}
        projects={data.projects.map(setupProject)}
        tokens={usableTokens(tokens?.tokens ?? [])}
        apiUrl={new URL(serverEnv().apiUrl).origin}
        vercel={(await getAuthConfig()).vercel}
      />
    );
  }
  if (offer && data.projects.length === 0) {
    // Carries on what GitHub answered, so the page can still say it.
    const answer = new URLSearchParams(
      Object.entries(query).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])),
    );
    redirect(`/${org.slug}?setup${answer.size ? `&${answer}` : ""}`);
  }

  const progress =
    offer && tokens
      ? setupProgress(defaultProject(data.projects.map(setupProject)), usableTokens(tokens.tokens))
      : null;
  return (
    <ProjectsView
      org={{ slug: org.slug, name: org.name }}
      projects={data.projects}
      setup={progress && progress.next !== "run" ? { next: progress.next, count: progress.count } : null}
    />
  );
}
