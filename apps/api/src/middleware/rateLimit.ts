import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context";
import { HttpError } from "../errors";

export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

const PRUNE_THRESHOLD = 10_000;

/**
 * In-memory token bucket rate limiter (PLAN C7).
 * Single-process API; keys are trusted client IPs or authenticated principals.
 */
export class TokenBucketLimiter {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();
  private readonly refillPerSec: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;

  constructor(
    readonly capacity: number,
    readonly windowSeconds: number,
    now: () => number = () => Date.now(),
  ) {
    this.refillPerSec = capacity / windowSeconds;
    this.refillPerMs = this.refillPerSec / 1000;
    this.now = now;
  }

  private refill(key: string, ts: number): { tokens: number; updatedAt: number } {
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: this.capacity, updatedAt: ts };
      this.buckets.set(key, b);
      return b;
    }
    const elapsed = Math.max(0, ts - b.updatedAt);
    if (elapsed > 0) {
      b.tokens = Math.min(this.capacity, b.tokens + elapsed * this.refillPerMs);
      b.updatedAt = ts;
    }
    return b;
  }

  private retryAfter(tokens: number): number {
    return Math.max(1, Math.ceil((1 - tokens) / this.refillPerSec));
  }

  /** Check whether a key has capacity without consuming a token. */
  check(key: string): RateLimitResult {
    const b = this.refill(key, this.now());
    if (b.tokens >= 1) return { allowed: true, retryAfterSeconds: 0 };
    return { allowed: false, retryAfterSeconds: this.retryAfter(b.tokens) };
  }

  /** Consume one token for `key`. */
  consume(key: string): RateLimitResult {
    const ts = this.now();
    if (this.buckets.size > PRUNE_THRESHOLD) this.prune(ts);
    const b = this.refill(key, ts);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, retryAfterSeconds: 0 };
    }
    return { allowed: false, retryAfterSeconds: this.retryAfter(b.tokens) };
  }

  private prune(ts: number): void {
    const staleMs = this.windowSeconds * 1000;
    for (const [k, b] of this.buckets) {
      if (ts - b.updatedAt >= staleMs) this.buckets.delete(k);
    }
  }
}

/**
 * C6 step 5 / C7: 600 req/min per authenticated principal (userId or tokenId). `account` limits then cover the
 * user's sessions and all their tokens together, so making more tokens does not buy more requests.
 */
export function principalRateLimit(limiter: TokenBucketLimiter, account: TokenBucketLimiter[] = []) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const p = c.get("principal");
    const key = p.kind === "token" ? `token:${p.tokenId}` : `user:${p.userId}`;
    for (const [l, k] of [[limiter, key] as const, ...account.map((a) => [a, p.userId] as const)]) {
      const res = l.consume(k);
      if (!res.allowed) {
        throw new HttpError(429, "rate_limited", "Too many requests.", undefined, res.retryAfterSeconds);
      }
    }
    await next();
  });
}
