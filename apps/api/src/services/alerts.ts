import { isIP } from "node:net";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv } from "../context";
import type { Db } from "../db/client";
import { apiTokens, tokenNetworks, users } from "../db/schema";
import { TokenBucketLimiter } from "../middleware/rateLimit";
import { writeAuditRow } from "./audit";
import type { AlertDetails, AlertKind, Mailer } from "./mailer";

type TokenRow = typeof apiTokens.$inferSelect;

/** Per kind and per token or user, so a noisy CI token cannot use up the alerts of another one. */
const EMAILS_PER_DAY = 5;

/**
 * The network an IP belongs to: /16 for IPv4, /32 for IPv6. Home and mobile addresses change often inside
 * these, and an alert for each change would soon be ignored. Someone on the same provider can go unnoticed.
 */
export function networkOf(ip: string): string | null {
  const addr = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  if (isIP(addr) === 4) return `${addr.split(".").slice(0, 2).join(".")}.0.0/16`;
  if (isIP(addr) !== 6) return null;
  const groups = (addr.split("::")[0] ?? "").split(":");
  const hex = (g: string | undefined) => Number.parseInt(g || "0", 16).toString(16);
  return `${hex(groups[0])}:${hex(groups[1])}::/32`;
}

const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(Firefox|FxiOS)\//, "Firefox"],
  [/\b(Chrome|CriOS)\//, "Chrome"],
  [/\bVersion\/.*\bSafari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/\b(iPhone|iPad|iPod)\b/, "iOS"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMac OS X\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

/** Fixed words only. The header is written by the caller and must never reach an email as it is. */
export function describeDevice(userAgent: string | null | undefined): string {
  const find = (list: [RegExp, string][]) => list.find(([re]) => re.test(userAgent ?? ""))?.[1];
  const browser = find(BROWSERS);
  const system = find(SYSTEMS);
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? (system ? `A browser on ${system}` : "An unknown browser");
}

const label = (t: { name: string; displayPrefix: string }) => ({ name: t.name, prefix: `hush_${t.displayPrefix}` });

/**
 * Tells people about use of their account they may not have made. Alerts never block a request.
 * Token events are also written to the audit log, which has no daily limit.
 */
export function createAlerts(db: Db, mailer?: Mailer) {
  const quota = new TokenBucketLimiter(EMAILS_PER_DAY, 86_400);

  function email<K extends AlertKind>(kind: K, userId: string, subject: string, details: AlertDetails<K>) {
    if (!mailer || !quota.consume(`${kind}:${subject}`).allowed) return;
    const to = db.select({ email: users.email }).from(users).where(eq(users.id, userId)).get()?.email;
    if (to) mailer.alert(to, kind, details);
  }

  function auditToken(
    c: Context<AppEnv>,
    t: TokenRow,
    action: "token.new_network" | "token.bulk_read",
    metadata: Record<string, unknown>,
  ) {
    writeAuditRow(db, {
      orgId: t.orgId,
      actorType: "token",
      actorId: t.id,
      actorName: t.name,
      actorTokenPrefix: `hush_${t.displayPrefix}`,
      action,
      target: t.id,
      ip: c.get("clientIp") || null,
      userAgent: c.req.header("user-agent") ?? null,
      requestId: c.get("requestId"),
      metadata,
    });
  }

  return {
    newDevice(userId: string, from: { ip: string | null; userAgent: string | null }) {
      email("new_device", userId, userId, { device: describeDevice(from.userAgent), ip: from.ip, at: new Date() });
    },

    tokenCreated(
      c: Context<AppEnv>,
      userId: string,
      t: { name: string; displayPrefix: string; scope: "read" | "write"; limit: string | null; expiresAt: Date | null },
    ) {
      email("token_created", userId, userId, {
        token: label(t),
        scope: t.scope,
        limit: t.limit,
        expiresAt: t.expiresAt,
        ip: c.get("clientIp"),
        at: new Date(),
      });
    },

    /** Runs on every token request. `t` is the row as it was before this use. */
    tokenUsed(c: Context<AppEnv>, t: TokenRow) {
      const ip = c.get("clientIp");
      const network = networkOf(ip);
      // The first use has nothing to compare with, and the owner was just told about the new token.
      const last = t.lastUsedIp ? networkOf(t.lastUsedIp) : null;
      if (!t.alerts || !network || !last || network === last) return;
      const known = db
        .select({ network: tokenNetworks.network })
        .from(tokenNetworks)
        .where(and(eq(tokenNetworks.tokenId, t.id), eq(tokenNetworks.network, network)))
        .get();
      if (known) return;
      const firstSeenAt = new Date();
      // `last` too: a first use, or one while alerts were off, is only known from the token's row.
      const rows = [network, last].map((n) => ({ tokenId: t.id, network: n, firstSeenAt }));
      db.insert(tokenNetworks).values(rows).onConflictDoNothing().run();
      auditToken(c, t, "token.new_network", { network });
      email("token_new_network", t.userId, t.id, { token: label(t), ip, at: firstSeenAt });
    },

    vercelConnected(c: Context<AppEnv>, userId: string, team: string) {
      email("vercel_connected", userId, userId, { team, ip: c.get("clientIp"), at: new Date() });
    },

    keysArrived(c: Context<AppEnv>, userId: string, requestId: string, d: { project: string; count: number }) {
      email("keys_arrived", userId, requestId, { ...d, ip: c.get("clientIp"), at: new Date() });
    },

    vercelLost(userId: string, connectionId: string, team: string) {
      email("vercel_lost", userId, connectionId, { team });
    },

    vercelFailed(userId: string, projectId: string, project: string) {
      email("vercel_sync_failed", userId, projectId, { project });
    },

    tokenBulkRead(c: Context<AppEnv>, tokenId: string, read: { count: number; of: "secrets" | "environments" }) {
      const t = db.select().from(apiTokens).where(eq(apiTokens.id, tokenId)).get();
      if (!t?.alerts) return;
      auditToken(c, t, "token.bulk_read", { ...read });
      email("token_bulk_read", t.userId, t.id, { token: label(t), ...read, ip: c.get("clientIp"), at: new Date() });
    },
  };
}

export type Alerts = ReturnType<typeof createAlerts>;
