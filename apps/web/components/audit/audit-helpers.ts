import type { AuditAction, AuditEvent, AuditGroup } from "@hush/shared";

export type TimezoneMode = "local" | "utc";
export type AuditGroupFilter = "all" | AuditGroup;
export type AuditSeverity = "write" | "reveal" | "destructive" | "neutral";

export const AUDIT_GROUP_TABS: readonly { value: AuditGroupFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "writes", label: "Writes" },
  { value: "reveals", label: "Reveals" },
  { value: "auth", label: "Sign-ins" },
  { value: "tokens", label: "Tokens" },
];

const DESTRUCTIVE_ACTIONS = new Set<AuditAction>([
  "project.delete",
  "env.delete",
  "secret.delete",
  "token.revoke",
  "token.auth_failed",
  "token.new_network",
  "token.bulk_read",
  "auth.login_failed",
  "auth.login_disabled",
  "auth.two_factor_failed",
  "auth.two_factor_off",
  "user.two_factor_reset",
  "user.disable",
  "user.delete",
]);

const ACTION_LABELS: Record<AuditAction, string> = {
  "project.create": "PROJ NEW",
  "project.update": "PROJ EDIT",
  "project.delete": "PROJ DEL",
  "env.create": "ENV NEW",
  "env.delete": "ENV DEL",
  "secret.create": "SECRET NEW",
  "secret.update": "SECRET EDIT",
  "secret.delete": "SECRET DEL",
  "secret.restore": "RESTORE",
  "secrets.batch": "BATCH",
  "secrets.copy": "COPY",
  "kek.rotate": "KEK ROTATE",
  "vercel.connect": "VERCEL ON",
  "vercel.disconnect": "VERCEL OFF",
  "vercel.link": "VERCEL LINK",
  "vercel.unlink": "UNLINK",
  "vercel.redeploy": "REDEPLOY",
  "vercel.sync": "VERCEL SYNC",
  "secret.reveal": "REVEAL",
  "secrets.export": "EXPORT",
  "auth.login": "SIGN IN",
  "auth.login_failed": "AUTH FAIL",
  "auth.login_disabled": "DISABLED",
  "auth.logout": "SIGN OUT",
  "auth.password_change": "PW CHANGE",
  "auth.password_reset": "PW RESET",
  "auth.two_factor_on": "2FA ON",
  "auth.two_factor_off": "2FA OFF",
  "auth.two_factor_failed": "CODE FAIL",
  "auth.backup_codes_new": "NEW BACKUP",
  "auth.github_connect": "GITHUB ON",
  "auth.github_disconnect": "GITHUB OFF",
  "auth.passkey_add": "PASSKEY ON",
  "auth.passkey_remove": "PASSKEY OFF",
  "user.create": "Created user",
  "user.disable": "USER OFF",
  "user.delete": "USER DEL",
  "user.password_set": "PW SET",
  "user.two_factor_reset": "2FA RESET",
  "token.create": "TOKEN NEW",
  "token.revoke": "TOKEN REV",
  "token.update": "TOKEN EDIT",
  "token.new_network": "NEW NETWORK",
  "token.bulk_read": "BULK READ",
  "token.auth_failed": "TOKEN FAIL",
};

const MONTHS_UPPER = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;
const MONTHS_MIXED = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function actionLabel(action: AuditAction): string {
  return ACTION_LABELS[action] ?? action.toUpperCase();
}

export function actionSeverity(event: Pick<AuditEvent, "action" | "group">): AuditSeverity {
  if (DESTRUCTIVE_ACTIONS.has(event.action)) return "destructive";
  if (event.group === "reveals") return "reveal";
  if (event.group === "writes") return "write";
  return "neutral";
}

export function normalizeTokenPrefix(prefix: string | null): string | null {
  if (!prefix) return null;
  return prefix.startsWith("hush_") ? prefix : `hush_${prefix}`;
}

export function formatActor(event: Pick<AuditEvent, "actorType" | "actorName" | "actorTokenPrefix">): {
  primary: string;
  tokenPrefix: string | null;
} {
  const tokenPrefix = normalizeTokenPrefix(event.actorTokenPrefix);
  if (event.actorType === "token") {
    return {
      primary: event.actorName || "API token",
      tokenPrefix,
    };
  }
  if (event.actorType === "system") {
    return { primary: event.actorName || "system", tokenPrefix: null };
  }
  if (event.actorType === "anonymous") {
    return { primary: event.actorName || "anonymous", tokenPrefix: null };
  }
  return { primary: event.actorName || "Unknown user", tokenPrefix: null };
}

export type TargetSegment = {
  kind: "project" | "env" | "key";
  value: string;
};

export function formatTargetParts(
  event: Pick<AuditEvent, "projectSlug" | "environmentSlug" | "secretKey">,
): TargetSegment[] {
  const parts: TargetSegment[] = [];
  if (event.projectSlug) parts.push({ kind: "project", value: event.projectSlug });
  if (event.environmentSlug) parts.push({ kind: "env", value: event.environmentSlug });
  if (event.secretKey) parts.push({ kind: "key", value: event.secretKey });
  return parts;
}

export function formatTimeHMS(iso: string, tz: TimezoneMode): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const h = tz === "utc" ? d.getUTCHours() : d.getHours();
  const m = tz === "utc" ? d.getUTCMinutes() : d.getMinutes();
  const s = tz === "utc" ? d.getUTCSeconds() : d.getSeconds();
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

export function formatFullTimestamp(iso: string, tz: TimezoneMode): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = tz === "utc" ? d.getUTCDate() : d.getDate();
  const month = MONTHS_MIXED[tz === "utc" ? d.getUTCMonth() : d.getMonth()];
  const year = tz === "utc" ? d.getUTCFullYear() : d.getFullYear();
  const time = formatTimeHMS(iso, tz);
  return `${day} ${month} ${year}, ${time}${tz === "utc" ? " UTC" : ""}`;
}

export function calendarDayKey(d: Date, tz: TimezoneMode): string {
  const year = tz === "utc" ? d.getUTCFullYear() : d.getFullYear();
  const month = (tz === "utc" ? d.getUTCMonth() : d.getMonth()) + 1;
  const day = tz === "utc" ? d.getUTCDate() : d.getDate();
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function formatDateUpper(d: Date, tz: TimezoneMode): string {
  const day = tz === "utc" ? d.getUTCDate() : d.getDate();
  const month = MONTHS_UPPER[tz === "utc" ? d.getUTCMonth() : d.getMonth()];
  const year = tz === "utc" ? d.getUTCFullYear() : d.getFullYear();
  return `${pad2(day)} ${month} ${year}`;
}

export type AuditDayGroup = {
  key: string;
  label: string;
  events: AuditEvent[];
};

export function groupEventsByDay(events: AuditEvent[], tz: TimezoneMode, referenceNow: Date | null): AuditDayGroup[] {
  let todayKey: string | null = null;
  let yesterdayKey: string | null = null;

  if (referenceNow) {
    todayKey = calendarDayKey(referenceNow, tz);
    const yesterday = new Date(referenceNow.getTime() - 86_400_000);
    yesterdayKey = calendarDayKey(yesterday, tz);
  }

  const groups: AuditDayGroup[] = [];
  const byKey = new Map<string, AuditDayGroup>();

  for (const event of events) {
    const d = new Date(event.at);
    const valid = !Number.isNaN(d.getTime());
    const key = valid ? calendarDayKey(d, tz) : "unknown";
    let group = byKey.get(key);
    if (!group) {
      let label = "UNKNOWN DATE";
      if (valid) {
        const formatted = formatDateUpper(d, tz);
        if (todayKey && key === todayKey) {
          label = `TODAY · ${formatted}`;
        } else if (yesterdayKey && key === yesterdayKey) {
          label = `YESTERDAY · ${formatted}`;
        } else {
          label = formatted;
        }
      }
      group = { key, label, events: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.events.push(event);
  }

  return groups;
}

export function matchesQuickFilter(event: AuditEvent, rawQuery: string): boolean {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) return true;

  const terms = trimmed.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;

  const tokenPrefix = normalizeTokenPrefix(event.actorTokenPrefix);
  const targetSlash = formatTargetParts(event)
    .map((p) => p.value)
    .join("/");
  const haystack = [
    event.id,
    event.action,
    actionLabel(event.action),
    event.group,
    event.actorType,
    event.actorName,
    event.actorTokenPrefix,
    tokenPrefix,
    event.projectSlug,
    event.environmentSlug,
    event.secretKey,
    targetSlash,
    event.ip,
    event.userAgent,
    event.requestId,
  ]
    .filter((v): v is string => Boolean(v))
    .join(" ")
    .toLowerCase();

  return terms.every((term) => haystack.includes(term));
}

export function mergeEventsById(existing: AuditEvent[], incoming: AuditEvent[]): AuditEvent[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((e) => e.id));
  const merged = [...existing];
  for (const event of incoming) {
    if (!seen.has(event.id)) {
      seen.add(event.id);
      merged.push(event);
    }
  }
  return merged;
}

export function serializeNdjson(events: AuditEvent[]): string {
  if (events.length === 0) return "";
  return `${events.map((event) => JSON.stringify(event)).join("\n")}\n`;
}

export function downloadNdjson(orgSlug: string, events: AuditEvent[]): void {
  const content = serializeNdjson(events);
  const blob = new Blob([content], { type: "application/x-ndjson;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
  const a = document.createElement("a");
  a.href = url;
  a.download = `${orgSlug}-audit-${stamp}.ndjson`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
