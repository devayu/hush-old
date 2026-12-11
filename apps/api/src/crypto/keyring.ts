export type Keyring = { primaryId: string; keys: Map<string, Uint8Array> };

const KEK_ID_RE = /^[a-z0-9]{1,16}$/;
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export class KeyringError extends Error {
  override name = "KeyringError";
}

/** Parse `<kek_id>:<base64 of 32 bytes>` lines; the first line is the primary. */
export function parseKeyring(text: string): Keyring {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (lines.length === 0) throw new KeyringError("keyring is empty");

  const keys = new Map<string, Uint8Array>();
  let primaryId = "";
  lines.forEach((line, i) => {
    const sep = line.indexOf(":");
    if (sep === -1) throw new KeyringError(`keyring line ${i + 1}: expected <id>:<base64>`);
    const id = line.slice(0, sep);
    const b64 = line.slice(sep + 1);
    if (!KEK_ID_RE.test(id)) throw new KeyringError(`keyring line ${i + 1}: bad key id`);
    if (!B64_RE.test(b64) || b64.length % 4 !== 0) throw new KeyringError(`keyring line ${i + 1}: bad base64`);
    const bytes = new Uint8Array(Buffer.from(b64, "base64"));
    if (bytes.length !== 32) throw new KeyringError(`keyring line ${i + 1}: key must be 32 bytes`);
    if (keys.has(id)) throw new KeyringError(`keyring line ${i + 1}: duplicate key id`);
    keys.set(id, bytes);
    if (i === 0) primaryId = id;
  });
  return { primaryId, keys };
}

/** One keyring line with a fresh random 32-byte key. */
export function generateKeyLine(id: string): string {
  if (!KEK_ID_RE.test(id)) throw new KeyringError("key id must match ^[a-z0-9]{1,16}$");
  const key = crypto.getRandomValues(new Uint8Array(32));
  return `${id}:${Buffer.from(key).toString("base64")}`;
}

export function primaryKey(kr: Keyring): Uint8Array {
  const k = kr.keys.get(kr.primaryId);
  if (!k) throw new KeyringError("primary key missing");
  return k;
}
