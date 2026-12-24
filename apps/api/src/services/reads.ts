import { LIMITS } from "@hush/shared";
import type { Context } from "hono";
import type { Principal } from "../auth/principal";
import type { AppEnv } from "../context";
import { HttpError } from "../errors";
import type { Alerts } from "./alerts";

const HOUR_MS = 3_600_000;
const CONFIRMED_MS = LIMITS.revealMinutes * 60_000;
/** A token normally exports one environment over and over. Reading this widely in an hour is unusual. */
const TOKEN_LIMITS = { secrets: 10, environments: 5 } as const;

/** Different items per key inside a sliding window. In memory, so a restart starts again. */
class RecentItems {
  private readonly byKey = new Map<string, Map<string, number>>();
  constructor(
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  private live(key: string): Map<string, number> {
    const items = this.byKey.get(key) ?? new Map<string, number>();
    for (const [item, at] of items) if (this.now() - at >= this.windowMs) items.delete(item);
    return items;
  }

  /** How many different items there would be with `add` included. */
  countWith(key: string, add: string[]): number {
    const items = this.live(key);
    return items.size + new Set(add.filter((i) => !items.has(i))).size;
  }

  add(key: string, add: string[]): void {
    const items = this.live(key);
    for (const i of add) if (!items.has(i)) items.set(i, this.now());
    this.byKey.set(key, items);
  }
}

/**
 * Guards who sees a value. A signed-in user confirms it is them before the first one, and again after a while, so
 * a stolen session cookie shows nothing. A token is never stopped, because that could break a deploy: when it
 * reads unusually widely, its owner gets an alert.
 */
export function createReads(alerts: Alerts, now: () => number = Date.now) {
  const confirmed = new Map<string, number>();
  const tokenReads = new RecentItems(HOUR_MS, now);
  const alerted = new Map<string, number>();

  function token(c: Context<AppEnv>, tokenId: string, of: keyof typeof TOKEN_LIMITS, item: string) {
    const key = `${of}:${tokenId}`;
    tokenReads.add(key, [item]);
    const count = tokenReads.countWith(key, []);
    if (count < TOKEN_LIMITS[of] || now() - (alerted.get(key) ?? 0) < HOUR_MS) return;
    alerted.set(key, now());
    alerts.tokenBulkRead(c, tokenId, { count, of });
  }

  return {
    /** Call before unlocking anything. Throws when a session has to confirm first. */
    requireConfirmed(c: Context<AppEnv>) {
      const p = c.get("principal");
      if (p.kind === "session" && (confirmed.get(p.sessionId) ?? 0) <= now()) {
        throw new HttpError(403, "confirm_required", "Confirm it's you to open secrets.");
      }
    },
    reveal(c: Context<AppEnv>, environmentId: string, key: string) {
      const p = c.get("principal");
      if (p.kind === "token") token(c, p.tokenId, "secrets", `${environmentId}/${key}`);
    },
    export(c: Context<AppEnv>, environmentId: string) {
      const p = c.get("principal");
      if (p.kind === "token") token(c, p.tokenId, "environments", environmentId);
    },
    /** After `confirm.check` passed for this session. */
    confirmed(p: Extract<Principal, { kind: "session" }>) {
      for (const [id, until] of confirmed) if (until <= now()) confirmed.delete(id);
      confirmed.set(p.sessionId, now() + CONFIRMED_MS);
    },
  };
}

export type Reads = ReturnType<typeof createReads>;
