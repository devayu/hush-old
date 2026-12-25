import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { type CliLoginGrant, type CliLoginPoll, cliLoginContext, sealValue } from "@hush/shared";
import { notFound } from "../errors";

type Login = {
  publicKey: string;
  secretHash: Buffer;
  code: string;
  device: string;
  ip: string | null;
  createdAt: number;
  status: "pending" | "approving" | "approved" | "denied";
  sealed?: string;
};

const TTL_MS = 10 * 60_000;
export const CLI_LOGIN_TTL_SECONDS = TTL_MS / 1000;
/** Requests cost nothing to make, so the list needs an end. */
const MAX_OPEN = 5000;
/** No vowels, so no words. */
const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

const hash = (secret: string) => createHash("sha256").update(secret).digest();
const letters = (n: number) => Array.from({ length: n }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");

/** The computer writes its own name, and it ends up in a token list and an email. */
export function deviceName(raw: string): string {
  const clean = raw
    .replace(/[^\p{L}\p{N} ._'()-]/gu, "")
    .trim()
    .slice(0, 60);
  return clean || "Unnamed computer";
}

/**
 * Computers waiting for someone to approve them in the browser. In memory only: a restart in the middle means
 * running `hush login` again.
 *
 * The address of the approval page holds a random id. The short code is only there to compare by eye. Finding a
 * request by its code would let a stranger approve someone else's computer into the stranger's account, and that
 * computer would then upload its secrets there.
 */
export function createCliLogins(now: () => number = Date.now) {
  const logins = new Map<string, Login>();

  function dropExpired() {
    // Oldest first, because a Map keeps the order of insertion and every request lives equally long.
    for (const [id, l] of logins) {
      if (now() - l.createdAt < TTL_MS) break;
      logins.delete(id);
    }
  }

  function find(id: string): Login {
    dropExpired();
    const login = logins.get(id);
    if (!login) throw notFound();
    return login;
  }

  return {
    /** Null when too many are open. Throws when `publicKey` is not a valid key. */
    async start(input: { publicKey: string; device: string; ip: string | null }) {
      dropExpired();
      if (logins.size >= MAX_OPEN) return null;
      await sealValue("", input.publicKey, "check", "login");
      const id = randomBytes(24).toString("base64url");
      const secret = randomBytes(24).toString("base64url");
      const code = `${letters(4)}-${letters(4)}`;
      logins.set(id, {
        publicKey: input.publicKey,
        secretHash: hash(secret),
        code,
        device: deviceName(input.device),
        ip: input.ip,
        createdAt: now(),
        status: "pending",
      });
      return { id, secret, code };
    },

    /** The answer stays until the request expires, so a computer that missed it can ask again. */
    poll(id: string, secret: string): CliLoginPoll {
      dropExpired();
      const login = logins.get(id);
      // A wrong secret looks the same as an unknown id.
      if (!login || !timingSafeEqual(hash(secret), login.secretHash)) return { status: "expired" };
      if (login.status === "denied") return { status: "denied" };
      if (login.sealed) return { status: "approved", sealed: login.sealed };
      return { status: "pending" };
    },

    get(id: string): Readonly<Login> {
      return find(id);
    },

    /** False when someone already answered it. */
    deny(id: string): boolean {
      const login = find(id);
      if (login.status !== "pending") return false;
      login.status = "denied";
      return true;
    },

    /** Runs `mint` at most once per request. False when someone already answered it. */
    async approve(id: string, mint: (login: Readonly<Login>) => CliLoginGrant): Promise<boolean> {
      const login = find(id);
      if (login.status !== "pending") return false;
      login.status = "approving";
      try {
        login.sealed = await sealValue(JSON.stringify(mint(login)), login.publicKey, cliLoginContext(id), "login");
        login.status = "approved";
        return true;
      } catch (e) {
        login.status = "pending";
        throw e;
      }
    },
  };
}

export type CliLogins = ReturnType<typeof createCliLogins>;
