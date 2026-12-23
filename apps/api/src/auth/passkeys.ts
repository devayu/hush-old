import type { PasskeyItem } from "@hush/shared";
import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { passkey, users, verification } from "../db/schema";
import { HttpError } from "../errors";
import { newId } from "../ids";
import { describeDevice } from "../services/alerts";

const CHALLENGE_MS = 5 * 60_000;
const MAX_PASSKEYS = 20;

/** Password managers say which one they are when a passkey is made. Apple and most security keys do not. */
const PROVIDERS: Record<string, string> = {
  "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4": "Google Password Manager",
  "fbfc3007-154e-4ecc-8c0b-6e020557d7bd": "Apple Passwords",
  "dd4ec289-e01d-41c9-bb89-70fa845d4bf2": "iCloud Keychain",
  "08987058-cadc-4b81-b6e1-30de50dcbe96": "Windows Hello",
  "9ddd1817-af5a-4672-a2b9-3e3dd95000a9": "Windows Hello",
  "6028b017-b1d4-4c02-b4b3-afcdafc96bb2": "Windows Hello",
  "bada5566-a7aa-401f-bd96-45619a55120d": "1Password",
  "d548826e-79b4-db40-a3d8-11116f7e8349": "Bitwarden",
  "531126d6-e717-415c-9320-3d9aa6981239": "Dashlane",
  "b84e4048-15dc-4dd0-8640-f4f60813c8af": "NordPass",
  "50726f74-6f6e-5061-7373-50726f746f6e": "Proton Pass",
  "0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6": "Keeper",
  "53414d53-554e-4700-0000-000000000000": "Samsung Pass",
};

type Step = "add" | "confirm";

/**
 * Adding, listing and removing passkeys, and using one to confirm a change. Signing in with one goes through
 * Better Auth's plugin. Every ceremony needs the fingerprint, face or PIN, so a passkey counts as two factors.
 */
export function createPasskeys(db: Db, uiOrigin: string) {
  const rpID = new URL(uiOrigin).hostname;
  const challengeId = (step: Step, userId: string) => `passkey-${step}-${userId}`;

  /** One per user and step; asking again replaces it. */
  function keepChallenge(step: Step, userId: string, challenge: string) {
    const identifier = challengeId(step, userId);
    const now = new Date();
    db.transaction((tx) => {
      tx.delete(verification).where(eq(verification.identifier, identifier)).run();
      tx.insert(verification)
        .values({
          id: newId(),
          identifier,
          value: challenge,
          expiresAt: new Date(now.getTime() + CHALLENGE_MS),
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
  }

  /** Works once, whether or not the answer turns out to be right. */
  function takeChallenge(step: Step, userId: string): string | null {
    const [row] = db
      .delete(verification)
      .where(eq(verification.identifier, challengeId(step, userId)))
      .returning()
      .all();
    return row && row.expiresAt.getTime() > Date.now() ? row.value : null;
  }

  const rowsOf = (userId: string) =>
    db.select().from(passkey).where(eq(passkey.userId, userId)).orderBy(desc(passkey.createdAt)).all();
  const descriptor = (row: typeof passkey.$inferSelect) => ({
    id: row.credentialID,
    transports: (row.transports?.split(",").filter(Boolean) ?? []) as AuthenticatorTransportFuture[],
  });

  return {
    list(userId: string): PasskeyItem[] {
      return rowsOf(userId).map((r) => ({
        id: r.id,
        name: r.name,
        createdAt: r.createdAt.toISOString(),
        lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
      }));
    },

    async addOptions(userId: string) {
      const user = db.select({ email: users.email }).from(users).where(eq(users.id, userId)).get();
      if (!user) throw new HttpError(401, "unauthenticated", "Sign in to continue.");
      const rows = rowsOf(userId);
      if (rows.length >= MAX_PASSKEYS) {
        throw new HttpError(409, "conflict", `You can have ${MAX_PASSKEYS} passkeys. Remove one first.`);
      }
      const options = await generateRegistrationOptions({
        rpName: "hush",
        rpID,
        // The authenticator stores this next to the key, so it must not say who the user is.
        userID: new TextEncoder().encode(userId),
        userName: user.email,
        userDisplayName: user.email,
        attestationType: "none",
        excludeCredentials: rows.map(descriptor),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      keepChallenge("add", userId, options.challenge);
      return options;
    },

    /** The new row, for the audit log. */
    async add(
      userId: string,
      response: Record<string, unknown>,
      userAgent: string | null,
    ): Promise<{ id: string; name: string }> {
      const refused = () => new HttpError(400, "validation_failed", "That passkey could not be verified. Try again.");
      const expectedChallenge = takeChallenge("add", userId);
      if (!expectedChallenge) throw refused();
      const answer = response as unknown as RegistrationResponseJSON;
      const { verified, registrationInfo: info } = await verifyRegistrationResponse({
        response: answer,
        expectedChallenge,
        expectedOrigin: uiOrigin,
        expectedRPID: rpID,
        requireUserVerification: true,
      }).catch(() => ({ verified: false as const, registrationInfo: undefined }));
      if (!verified || !info) throw refused();
      const transports = Array.isArray(answer.response.transports) ? answer.response.transports : [];
      const row = {
        id: newId(),
        userId,
        name: PROVIDERS[info.aaguid] ?? describeDevice(userAgent),
        credentialID: info.credential.id,
        publicKey: Buffer.from(info.credential.publicKey).toString("base64"),
        counter: info.credential.counter,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        transports: transports.filter((t) => typeof t === "string" && /^[a-z-]{1,20}$/.test(t)).join(","),
        aaguid: info.aaguid,
        createdAt: new Date(),
      };
      if (db.insert(passkey).values(row).onConflictDoNothing().returning().all().length === 0) {
        throw new HttpError(409, "conflict", "That passkey is already in use.");
      }
      return { id: row.id, name: row.name };
    },

    remove(tx: Pick<Db, "delete">, userId: string, id: string): { name: string } {
      const [row] = tx
        .delete(passkey)
        .where(and(eq(passkey.id, id), eq(passkey.userId, userId)))
        .returning({ name: passkey.name })
        .all();
      if (!row) throw new HttpError(404, "not_found", "That passkey was already removed.");
      return row;
    },

    async confirmOptions(userId: string) {
      const rows = rowsOf(userId);
      if (rows.length === 0) throw new HttpError(409, "conflict", "This account has no passkey.");
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        allowCredentials: rows.map(descriptor),
      });
      keepChallenge("confirm", userId, options.challenge);
      return options;
    },

    /** True when `response` answers the last `confirmOptions` with one of this user's own passkeys. */
    async confirm(userId: string, response: Record<string, unknown>): Promise<boolean> {
      const expectedChallenge = takeChallenge("confirm", userId);
      const row =
        typeof response.id === "string"
          ? db
              .select()
              .from(passkey)
              .where(and(eq(passkey.credentialID, response.id), eq(passkey.userId, userId)))
              .get()
          : undefined;
      if (!expectedChallenge || !row) return false;
      const result = await verifyAuthenticationResponse({
        response: response as unknown as AuthenticationResponseJSON,
        expectedChallenge,
        expectedOrigin: uiOrigin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: { ...descriptor(row), publicKey: Buffer.from(row.publicKey, "base64"), counter: row.counter },
      }).catch(() => null);
      if (!result?.verified) return false;
      db.update(passkey)
        .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() })
        .where(eq(passkey.id, row.id))
        .run();
      return true;
    },
  };
}

export type Passkeys = ReturnType<typeof createPasskeys>;

/** A password reset recovers an account someone else may have added a passkey to. */
export function removePasskeys(db: Pick<Db, "delete">, userId: string): number {
  return db.delete(passkey).where(eq(passkey.userId, userId)).returning({ id: passkey.id }).all().length;
}
