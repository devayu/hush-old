import type { ProjectEnvStat, TokenMeta } from "@hush/shared";

const MAX_SLUG = 63;

/** Name -> slug: NFKD, strip marks, lowercase, runs of [^a-z0-9] -> "-", trim "-", cut to 63. */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/, "");
}

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const pad2 = (n: number) => String(n).padStart(2, "0");

/** "3 Dec 2026" (local time). */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Full timestamp for tooltips: "3 Dec 2026, 14:02:37". */
export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  return `${formatDate(iso)}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Short relative time: "just now", "5m ago", "2h ago", "3d ago", then the date. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return formatDate(iso);
}

/** "dev, staging and prod". */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

type EnvCellState = "set" | "missing" | "empty";

/** Reads the server's missingCount; never derives "behind" from raw counts. */
export function envCellState(env: Pick<ProjectEnvStat, "secretCount" | "missingCount">): EnvCellState {
  if (env.missingCount > 0) return "missing";
  if (env.secretCount === 0) return "empty";
  return "set";
}

type EnvSummary =
  | { kind: "none"; text: "No secrets" }
  | { kind: "ok"; text: "All set" }
  | { kind: "behind"; env: string; missing: number };

/** Worst env ("staging −2"), "All set" when nothing is missing, "No secrets" when the project has 0 keys. */
export function envSummary(project: { secretCount: number; envs: ProjectEnvStat[] }): EnvSummary {
  if (project.secretCount === 0) return { kind: "none", text: "No secrets" };
  let worst: ProjectEnvStat | null = null;
  for (const e of [...project.envs].sort((a, b) => a.position - b.position)) {
    if (e.missingCount > 0 && (worst === null || e.missingCount > worst.missingCount)) worst = e;
  }
  if (!worst) return { kind: "ok", text: "All set" };
  return { kind: "behind", env: worst.slug, missing: worst.missingCount };
}

export function filterProjects<T extends { name: string; slug: string }>(projects: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return projects;
  return projects.filter((p) => p.name.toLowerCase().includes(q) || p.slug.includes(q));
}

const DAY = 86_400_000;

type TokenStatus =
  | { kind: "revoked" }
  | { kind: "expired" }
  | { kind: "active" }
  | { kind: "expiring"; in: string; soon: boolean };

const units = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** A day or less, rounded up: "24 hours", "45 minutes". */
function shortTime(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  return minutes >= 60 ? units(Math.ceil(minutes / 60), "hour") : units(minutes, "minute");
}

export function tokenStatus(t: Pick<TokenMeta, "expiresAt" | "revokedAt">, now: number = Date.now()): TokenStatus {
  if (t.revokedAt) return { kind: "revoked" };
  if (!t.expiresAt) return { kind: "active" };
  const left = new Date(t.expiresAt).getTime() - now;
  if (left <= 0) return { kind: "expired" };
  const days = Math.ceil(left / DAY);
  return { kind: "expiring", in: left > DAY ? units(days, "day") : shortTime(left), soon: days <= 7 };
}

/** "hush_ab12cd…": the API's displayPrefix may or may not carry the `hush_` marker. */
export function tokenPrefix(t: Pick<TokenMeta, "displayPrefix">): string {
  const p = t.displayPrefix.startsWith("hush_") ? t.displayPrefix : `hush_${t.displayPrefix}`;
  return `${p}…`;
}

/** "All projects" / "demo" / "demo · prod". */
export function tokenLimit(t: Pick<TokenMeta, "projectSlug" | "envSlug">): string {
  if (!t.projectSlug) return "All projects";
  return t.envSlug ? `${t.projectSlug} · ${t.envSlug}` : t.projectSlug;
}

/** Parses the custom-expiry field: a whole number of days, 1 or more; null when invalid. */
export function parseDays(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number.parseInt(s, 10);
  return n >= 1 ? n : null;
}

/** Every token that goes when `id` is revoked: the ones it made, the ones those made, and so on. */
export function tokensMadeWith<T extends { id: string; parentId: string | null }>(tokens: T[], id: string): T[] {
  return tokens.filter((t) => t.parentId === id).flatMap((t) => [t, ...tokensMadeWith(tokens, t.id)]);
}
