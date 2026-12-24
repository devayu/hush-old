export const VERCEL_TARGETS = ["production", "preview", "development"] as const;
export type VercelTarget = (typeof VERCEL_TARGETS)[number];

export type VercelEnvItem = {
  id?: string;
  key: string;
  type: string;
  target?: string[] | string | null;
  gitBranch?: string | null;
  customEnvironmentIds?: string[] | null;
  configurationId?: string | null;
};

export type VercelSkippedKey = { key: string; reason: string };

/** Vercel lets an integration change only what it added, and does not show it the rest. So this comes from a refusal. */
export const VERCEL_KEPT =
  "Vercel already has its own and won't let hush change it. Delete it in Vercel and hush sends the one from here.";

export type VercelPushPlan = {
  create: string[];
  update: string[];
  blocked: VercelSkippedKey[];
  extra: string[];
};

export function vercelTargetsOf(item: VercelEnvItem): string[] {
  return Array.isArray(item.target) ? item.target : item.target ? [item.target] : [];
}

/**
 * Compares hush keys with one Vercel target. A variable shared with another target is blocked:
 * an upsert could change its value there too (for example production credentials in previews).
 * `own` says which variables of an integration are hush's to change.
 */
export function planVercelPush(
  keys: string[],
  existing: VercelEnvItem[],
  target: VercelTarget,
  own: (item: VercelEnvItem) => boolean = () => false,
): VercelPushPlan {
  const live = new Map<string, VercelEnvItem[]>();
  for (const item of existing) {
    // Branch overrides are separate variables; the target-wide value does not touch them.
    if (!vercelTargetsOf(item).includes(target) || item.gitBranch) continue;
    live.set(item.key, [...(live.get(item.key) ?? []), item]);
  }
  const plan: VercelPushPlan = { create: [], update: [], blocked: [], extra: [] };
  for (const key of [...keys].sort()) {
    const items = live.get(key);
    if (!items) {
      plan.create.push(key);
      continue;
    }
    const others = new Set(items.flatMap(vercelTargetsOf).filter((t) => t !== target));
    if (items.some((i) => i.customEnvironmentIds?.length)) others.add("a custom environment");
    if (items.some((i) => (i.configurationId && !own(i)) || i.type === "system")) {
      plan.blocked.push({ key, reason: "managed by a Vercel integration" });
    } else if (others.size > 0) {
      plan.blocked.push({ key, reason: `shared with ${[...others].join(", ")}; split it in Vercel first` });
    } else {
      plan.update.push(key);
    }
  }
  const wanted = new Set(keys);
  plan.extra = [...live.keys()].filter((k) => !wanted.has(k)).sort();
  return plan;
}

/** The hush slug for a Vercel project name, which may also hold dots and underscores. */
export function slugFromVercelName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

/** One Vercel target that a hush environment feeds. */
export type VercelTargetState = {
  target: VercelTarget;
  env: string;
  /** `paused`: something waits to be sent, but Vercel does not let hush in. */
  status: "ok" | "pending" | "failed" | "paused";
  syncedAt: string | null;
  error: string | null;
  /** Keys hush leaves alone in Vercel, and why. */
  skipped: VercelSkippedKey[];
  /** Production only: since when Vercel has values that no known deployment uses yet. */
  undeployedSince: string | null;
};

/**
 * `stale`: the live deployment is older than the values. `failed`: a newer one was tried and did not go live.
 * `none`: never deployed.
 */
export type VercelDeployState = "live" | "stale" | "building" | "failed" | "none";
export type VercelDeployResponse = { state: VercelDeployState };

export type VercelLinkState = {
  project: string;
  vercelProject: { id: string; name: string };
  targets: VercelTargetState[];
};

export type VercelStatusResponse = {
  connection: {
    team: string;
    connectedAt: string;
    /** Vercel took hush's access away. Links are kept for when it is connected again. */
    broken: boolean;
    addNew: boolean;
  } | null;
  links: VercelLinkState[];
};

export type VercelProjectItem = { id: string; name: string };
/** `partial` when the team has more projects than hush lists. */
export type VercelProjectsResponse = { projects: VercelProjectItem[]; partial: boolean };

/** `update` holds the keys whose value in Vercel, which hush did not put there, would be lost. */
export type VercelPlanResponse = {
  targets: { target: VercelTarget; env: string; create: string[]; update: string[]; skipped: VercelSkippedKey[] }[];
};

/** `taken`: Vercel projects whose name belongs to a hush project that already holds secrets. */
export type VercelImportResponse = { added: string[]; taken: string[] };
