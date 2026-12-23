import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { createOTP } from "@better-auth/utils/otp";
import { and, eq, like, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { account, passkey, twoFactor, users, verification } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";
import { TokenBucketLimiter } from "../middleware/rateLimit";
import { CODE_TTL_MINUTES, type Mailer } from "../services/mailer";
import type { Passkeys } from "./passkeys";

export type Proof = { password?: string; code?: string; passkey?: Record<string, unknown> };

export type SignInMethods = { twoFactor: boolean; password: boolean; github: boolean; passkey: boolean };

export type ConfirmIdentity = {
  /** Throws unless `proof` is a passkey of this user, or matches the strongest other factor they have. */
  check: (userId: string, proof: Proof) => Promise<void>;
  /** Emails a confirmation code to a user who has neither an authenticator nor a password. */
  sendCode: (userId: string) => void;
};

/** Better Auth's own primitives, passed in so this file does not depend on the library. */
export type AuthCrypto = {
  encrypt: (data: string) => Promise<string>;
  decrypt: (data: string) => Promise<string>;
  verifyPassword: (v: { hash: string; password: string }) => Promise<boolean>;
};

const EMAIL_CODE_ATTEMPTS = 5;

export function signInMethods(db: Pick<Db, "select">, userId: string): SignInMethods {
  const user = db.select({ on: users.twoFactorEnabled }).from(users).where(eq(users.id, userId)).get();
  const accounts = db
    .select({ provider: account.providerId, hash: account.password })
    .from(account)
    .where(eq(account.userId, userId))
    .all();
  return {
    twoFactor: user?.on === true,
    password: accounts.some((a) => a.provider === "credential" && a.hash),
    github: accounts.some((a) => a.provider === "github"),
    passkey: db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).get() !== undefined,
  };
}

export const KNOWN_DEVICE_PREFIX = "known-device-";

/** The next sign-in on each browser asks for a code, if there is an authenticator, and sends a new-device alert. */
export function forgetDevices(db: Pick<Db, "delete">, userId: string): void {
  db.delete(verification)
    .where(
      and(
        or(like(verification.identifier, "trust-device-%"), like(verification.identifier, `${KNOWN_DEVICE_PREFIX}%`)),
        eq(verification.value, userId),
      ),
    )
    .run();
}

const field = (path: "password" | "code", message: string) =>
  new HttpError(400, "validation_failed", message, [{ path, message }]);
const wrongCode = () => new HttpError(403, "invalid_code", "Code is incorrect or expired.");

/**
 * Asks a signed-in user to prove it is them before a step that outlives the session or weakens the account.
 * A passkey always works. Without one: an authenticator code (or backup code) when one is set up, else the
 * password, else an emailed code.
 * Attempts are counted before each check, so parallel guesses cannot slip through.
 */
export function createConfirmIdentity(
  db: Db,
  secret: string,
  crypt: AuthCrypto,
  passkeys: Pick<Passkeys, "confirm">,
  mailer?: Mailer,
): ConfirmIdentity {
  const burst = new TokenBucketLimiter(5, 60);
  const codes = new TokenBucketLimiter(10, 900);
  const sends = new TokenBucketLimiter(3, 600);
  const dailySends = new TokenBucketLimiter(20, 86_400);
  const consume = (limiter: TokenBucketLimiter, userId: string) => {
    const slot = limiter.consume(userId);
    if (!slot.allowed) {
      throw new HttpError(429, "rate_limited", "Too many requests.", undefined, slot.retryAfterSeconds);
    }
  };
  const emailCodeId = (userId: string) => `confirm-${userId}`;
  const digest = (userId: string, code: string) =>
    createHmac("sha256", secret).update(`hush/confirm/${userId}/${code}`).digest("hex");

  async function authenticatorOrBackupCode(userId: string, code: string): Promise<boolean> {
    const row = db.select().from(twoFactor).where(eq(twoFactor.userId, userId)).get();
    if (!row) return false;
    if (/^\d{6}$/.test(code)) {
      return createOTP(await crypt.decrypt(row.secret), { digits: 6, period: 30 }).verify(code);
    }
    const left = JSON.parse(await crypt.decrypt(row.backupCodes)) as string[];
    if (!left.includes(code)) return false;
    const backupCodes = await crypt.encrypt(JSON.stringify(left.filter((c) => c !== code)));
    // Matching on the old value makes each code usable once, even for two requests at the same moment.
    return (
      db
        .update(twoFactor)
        .set({ backupCodes })
        .where(and(eq(twoFactor.id, row.id), eq(twoFactor.backupCodes, row.backupCodes)))
        .returning({ id: twoFactor.id })
        .all().length === 1
    );
  }

  function emailedCode(userId: string, code: string): boolean {
    return db.transaction((tx) => {
      const row = tx
        .select()
        .from(verification)
        .where(eq(verification.identifier, emailCodeId(userId)))
        .get();
      if (!row) return false;
      const [hash = "", used = "0"] = row.value.split(":");
      const attempts = Number(used) + 1;
      const match = timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(digest(userId, code), "hex"));
      const expired = row.expiresAt.getTime() <= Date.now();
      if (match || expired || attempts >= EMAIL_CODE_ATTEMPTS) {
        tx.delete(verification).where(eq(verification.id, row.id)).run();
      } else {
        tx.update(verification)
          .set({ value: `${hash}:${attempts}` })
          .where(eq(verification.id, row.id))
          .run();
      }
      return match && !expired;
    });
  }

  return {
    async check(userId, proof) {
      if (proof.passkey) {
        consume(burst, userId);
        if (!(await passkeys.confirm(userId, proof.passkey))) {
          throw new HttpError(403, "invalid_passkey", "That passkey could not be verified.");
        }
        return;
      }
      const has = signInMethods(db, userId);
      if (has.twoFactor || !has.password) {
        const code = proof.code?.trim();
        if (!code) throw field("code", has.twoFactor ? "Enter your authenticator code." : "Enter the emailed code.");
        consume(burst, userId);
        consume(codes, userId);
        const ok = has.twoFactor ? await authenticatorOrBackupCode(userId, code) : emailedCode(userId, code);
        if (!ok) throw wrongCode();
        return;
      }
      if (!proof.password) throw field("password", "Enter your password.");
      consume(burst, userId);
      const row = db
        .select({ hash: account.password })
        .from(account)
        .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
        .get();
      if (!row?.hash || !(await crypt.verifyPassword({ hash: row.hash, password: proof.password }))) {
        throw new HttpError(403, "invalid_password", "Password is incorrect.");
      }
    },

    sendCode(userId) {
      const has = signInMethods(db, userId);
      const user = db.select({ email: users.email }).from(users).where(eq(users.id, userId)).get();
      if (has.twoFactor || has.password || !user || !mailer) {
        throw new HttpError(409, "conflict", "This account does not confirm changes by email.");
      }
      consume(sends, userId);
      consume(dailySends, userId);
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      const now = new Date();
      db.transaction((tx) => {
        tx.delete(verification)
          .where(eq(verification.identifier, emailCodeId(userId)))
          .run();
        tx.insert(verification)
          .values({
            id: newId(),
            identifier: emailCodeId(userId),
            value: `${digest(userId, code)}:0`,
            expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
            createdAt: now,
            updatedAt: now,
          })
          .run();
      });
      mailer.code(user.email, "confirm", code);
    },
  };
}
