import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import { DecryptError } from "./envelope";
import type { MasterKey } from "./master";

export type KmsConfig = {
  /** `projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>` */
  key: string;
  clientEmail: string;
  privateKey: string;
  privateKeyId: string;
  /** Tests only. */
  endpoint?: string;
};

const HOST = "https://cloudkms.googleapis.com";
const KEY_RE = /^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[\w-]+\/cryptoKeys\/[\w-]+$/;
const TOKEN_SECONDS = 3600;
const TIMEOUT_MS = 5000;
const RETRY_MS = [100, 500];

/** The key service can't be reached or refuses this server. Nothing is wrong with the stored data. */
export class KeyServiceError extends Error {
  override name = "KeyServiceError";
  constructor(readonly reason: string) {
    super(`key service: ${reason}`);
  }
}

/** Reads a Google service account key file. Throws without quoting any of it. */
export function parseKmsConfig(key: string, credentials: string): KmsConfig {
  if (!KEY_RE.test(key)) throw new Error("HUSH_KMS_KEY must be projects/…/locations/…/keyRings/…/cryptoKeys/…");
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(credentials);
    createPrivateKey(String(c.private_key));
  } catch {
    throw new Error("HUSH_KMS_CREDENTIALS is not a Google service account key");
  }
  if (typeof c.client_email !== "string" || typeof c.private_key_id !== "string")
    throw new Error("HUSH_KMS_CREDENTIALS is not a Google service account key");
  return {
    key,
    clientEmail: c.client_email,
    privateKey: String(c.private_key),
    privateKeyId: c.private_key_id,
  };
}

function signToken(config: KmsConfig, key: KeyObject, now: number): string {
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const body = `${part({ alg: "RS256", typ: "JWT", kid: config.privateKeyId })}.${part({
    iss: config.clientEmail,
    sub: config.clientEmail,
    aud: `${HOST}/`,
    iat: now,
    exp: now + TOKEN_SECONDS,
  })}`;
  return `${body}.${sign("sha256", Buffer.from(body), key).toString("base64url")}`;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

/** Google Cloud KMS. The key itself never reaches this process, only the environment keys it unlocks. */
export function kmsMaster(config: KmsConfig): MasterKey {
  const signingKey = createPrivateKey(config.privateKey);
  let token = { value: "", expires: 0 };

  function bearer(): string {
    const now = Math.floor(Date.now() / 1000);
    if (now > token.expires - 300) token = { value: signToken(config, signingKey, now), expires: now + TOKEN_SECONDS };
    return token.value;
  }

  async function attempt(verb: "encrypt" | "decrypt", body: string): Promise<Response> {
    try {
      return await fetch(`${config.endpoint ?? HOST}/v1/${config.key}:${verb}`, {
        method: "POST",
        headers: { authorization: `Bearer ${bearer()}`, "content-type": "application/json" },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new KeyServiceError("unreachable");
    }
  }

  async function call(verb: "encrypt" | "decrypt", input: Record<string, string>): Promise<Record<string, unknown>> {
    const body = JSON.stringify(input);
    for (let i = 0; ; i++) {
      const wait = RETRY_MS[i];
      let failure: KeyServiceError;
      try {
        const res = await attempt(verb, body);
        const out = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (res.ok && out) return out;
        const status = String((out?.error as { status?: unknown } | undefined)?.status ?? res.status);
        // A disabled key is also a 400, but with FAILED_PRECONDITION.
        if (verb === "decrypt" && status === "INVALID_ARGUMENT") throw new DecryptError();
        failure = new KeyServiceError(status);
        if (res.status !== 429 && res.status < 500 && !res.ok) throw failure;
      } catch (e) {
        if (!(e instanceof KeyServiceError) || e.reason !== "unreachable") throw e;
        failure = e;
      }
      if (wait === undefined) throw failure;
      await Bun.sleep(wait);
    }
  }

  async function run(verb: "encrypt" | "decrypt", field: string, input: Record<string, string>): Promise<Uint8Array> {
    const out = (await call(verb, input))[field];
    if (typeof out !== "string" || !out) throw new KeyServiceError("bad response");
    return new Uint8Array(Buffer.from(out, "base64"));
  }

  return {
    id: config.key,
    remote: true,
    wrap: (plaintext, aad) =>
      run("encrypt", "ciphertext", { plaintext: b64(plaintext), additionalAuthenticatedData: b64(aad) }),
    unwrap: (blob, aad) =>
      run("decrypt", "plaintext", { ciphertext: b64(blob), additionalAuthenticatedData: b64(aad) }),
  };
}
