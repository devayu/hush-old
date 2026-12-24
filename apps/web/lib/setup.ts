import type { ProjectListItem, TokenMeta } from "@hush/shared";

/** The guided setup, in the order a new account goes through it. Read from real data, so it is never stored. */
export const SETUP_STEPS = ["project", "secrets", "computer", "run"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export type SetupProject = { slug: string; name: string; env: string; secretCount: number };
export type SetupToken = Pick<TokenMeta, "id" | "name" | "createdAt" | "lastUsedAt" | "projectSlug" | "envSlug">;

/** Set once the person finishes or skips. Lives on `/[org]` only. */
export const SETUP_COOKIE = "setup-done";

/** The environment to work in: the first one that holds secrets, else the first one. */
export function setupProject(project: ProjectListItem): SetupProject {
  const envs = [...project.envs].sort((a, b) => a.position - b.position);
  const env = envs.find((e) => e.secretCount > 0) ?? envs[0];
  return { slug: project.slug, name: project.name, env: env?.slug ?? "dev", secretCount: env?.secretCount ?? 0 };
}

/** Prefer a project that already has secrets, so a returning person does not start over. */
export function defaultProject(projects: SetupProject[]): SetupProject | null {
  return projects.find((p) => p.secretCount > 0) ?? projects[0] ?? null;
}

/** Tokens a computer could use for this project now, newest first. */
export function usableTokens(tokens: TokenMeta[], now = Date.now()): SetupToken[] {
  return tokens
    .filter((t) => !t.revokedAt && (!t.expiresAt || Date.parse(t.expiresAt) > now))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(({ id, name, createdAt, lastUsedAt, projectSlug, envSlug }) => ({
      id,
      name,
      createdAt,
      lastUsedAt,
      projectSlug,
      envSlug,
    }));
}

const covers = (t: SetupToken, project: SetupProject) =>
  (!t.projectSlug || t.projectSlug === project.slug) && (!t.envSlug || t.envSlug === project.env);

/** The token that signed a computer in, or the newest one still waiting to be used. */
export function setupToken(tokens: SetupToken[], project: SetupProject | null) {
  const mine = project ? tokens.filter((t) => covers(t, project)) : [];
  return { used: mine.find((t) => t.lastUsedAt) ?? null, waiting: mine.find((t) => !t.lastUsedAt) ?? null };
}

/** hush cannot see an app start, so the last step is never done on its own. */
export function setupProgress(project: SetupProject | null, tokens: SetupToken[]) {
  const done: Record<SetupStep, boolean> = {
    project: project !== null,
    secrets: project !== null && project.secretCount > 0,
    computer: setupToken(tokens, project).used !== null,
    run: false,
  };
  const next = SETUP_STEPS.find((s) => !done[s]) ?? "run";
  return { done, next, count: SETUP_STEPS.filter((s) => done[s]).length };
}
