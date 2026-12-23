import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { DecryptError, openRaw, sealRaw } from "../src/crypto/envelope";
import { type KmsConfig, parseKmsConfig } from "../src/crypto/kms";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
export const KMS_KEY = "projects/hush-test/locations/here/keyRings/hush/cryptoKeys/master";
export const KMS_CREDENTIALS = JSON.stringify({
  type: "service_account",
  client_email: "api@hush-test.iam.gserviceaccount.com",
  private_key_id: "kid1",
  private_key: privateKey,
});

/** Behaves like the two Google Cloud KMS methods hush uses, and checks the caller's signed token. */
export function fakeKms() {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const calls: { verb: string; aad: string }[] = [];
  /** Replies with this error instead, `times` times. */
  let failure: { status: number; code: string; times: number } | undefined;

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const reply = (status: number, code: string) =>
        Response.json({ error: { code: status, status: code } }, { status });
      const [head = "", claims = "", sig = ""] = (req.headers.get("authorization") ?? "")
        .replace("Bearer ", "")
        .split(".");
      const signed = verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        createPublicKey(pair.publicKey.export({ type: "spki", format: "pem" })),
        Buffer.from(sig, "base64url"),
      );
      const { aud, exp } = signed ? JSON.parse(Buffer.from(claims, "base64url").toString()) : { aud: "", exp: 0 };
      if (aud !== "https://cloudkms.googleapis.com/" || exp * 1000 < Date.now()) return reply(401, "UNAUTHENTICATED");
      const verb = new URL(req.url).pathname.replace(`/v1/${KMS_KEY}:`, "");
      const body = (await req.json()) as Record<string, string>;
      const aad = Buffer.from(body.additionalAuthenticatedData ?? "", "base64");
      calls.push({ verb, aad: aad.toString() });
      if (failure && failure.times-- > 0) return reply(failure.status, failure.code);
      if (verb === "encrypt") {
        const sealed = sealRaw(key, new Uint8Array(Buffer.from(body.plaintext ?? "", "base64")), aad);
        return Response.json({
          name: `${KMS_KEY}/cryptoKeyVersions/1`,
          ciphertext: Buffer.from(sealed).toString("base64"),
        });
      }
      if (verb !== "decrypt") return reply(404, "NOT_FOUND");
      try {
        const plain = openRaw(key, new Uint8Array(Buffer.from(body.ciphertext ?? "", "base64")), aad);
        return Response.json({ plaintext: Buffer.from(plain).toString("base64") });
      } catch (e) {
        if (e instanceof DecryptError) return reply(400, "INVALID_ARGUMENT");
        throw e;
      }
    },
  });
  const config: KmsConfig = {
    ...parseKmsConfig(KMS_KEY, KMS_CREDENTIALS),
    endpoint: `http://127.0.0.1:${server.port}`,
  };
  return {
    config,
    calls,
    fail: (status: number, code: string, times = Number.POSITIVE_INFINITY) => {
      failure = { status, code, times };
    },
    work: () => {
      failure = undefined;
    },
    stop: () => server.stop(true),
  };
}
