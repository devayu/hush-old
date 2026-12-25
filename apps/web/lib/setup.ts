import type { ProjectListItem, TokenMeta } from "@hush/shared";

/** The guided setup, in the order a new account goes through it. Read from real data, so it is never stored. */
export const SETUP_STEPS = ["computer", "keys", "run"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** `total` counts every environment, `env` is the one to start the app with. */
export type SetupProject = { slug: string; name: string; env: string; total: number };
export type SetupToken = Pick<TokenMeta, "id" | "name" | "lastUsedAt">;

/** Set once the person finishes or skips. Lives on `/[org]` only. */
export const SETUP_COOKIE = "setup-done";

/** The environment to work in: the first one that holds secrets, else the first one. */
export function setupProject(project: ProjectListItem): SetupProject {
  const envs = [...project.envs].sort((a, b) => a.position - b.position);
  const env = envs.find((e) => e.secretCount > 0) ?? envs[0];
  return {
    slug: project.slug,
    name: project.name,
    env: env?.slug ?? "dev",
    total: envs.reduce((n, e) => n + e.secretCount, 0),
  };
}

/** Prefer a project that already has secrets, so a returning person does not start over. */
export function defaultProject(projects: SetupProject[]): SetupProject | null {
  return projects.find((p) => p.total > 0) ?? projects[0] ?? null;
}

/** Sign-ins that still work, newest first. */
export function usableTokens(tokens: TokenMeta[], now = Date.now()): SetupToken[] {
  return tokens
    .filter((t) => !t.revokedAt && (!t.expiresAt || Date.parse(t.expiresAt) > now))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(({ id, name, lastUsedAt }) => ({ id, name, lastUsedAt }));
}

/** The computer that signed in last, other than the ones in `known`. */
export function connectedAs(tokens: SetupToken[], known: ReadonlySet<string> = new Set()): SetupToken | null {
  return tokens.find((t) => t.lastUsedAt && !known.has(t.id)) ?? null;
}

/** hush cannot see an app start, so the last step is never done on its own. */
export function setupProgress(projects: SetupProject[], tokens: SetupToken[]) {
  const done: Record<SetupStep, boolean> = {
    computer: connectedAs(tokens) !== null,
    keys: projects.some((p) => p.total > 0),
    run: false,
  };
  const next = SETUP_STEPS.find((s) => !done[s]) ?? "run";
  return { done, next, count: SETUP_STEPS.filter((s) => done[s]).length };
}
