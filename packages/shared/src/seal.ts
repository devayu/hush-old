/**
 * Locks a value to one receiver, in both directions between a browser tab and the API. Opening a secret: the tab
 * makes a P-256 key that cannot be exported and the API answers with a box only that tab opens. Saving one: the
 * API hands out its key and the tab sends a box only the API opens. Whatever carries the box (the web server, a
 * proxy that inspects traffic, a log) sees noise. It does not help against someone who can change the page itself.
 */
const VERSION = "v1";
const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;
const POINT_BYTES = 65;
const IV_BYTES = 12;
/** Values are padded to this step, so the size of the box says little about the value. */
const PAD = 256;

/** Header in which the browser's public key travels. */
export const SEAL_HEADER = "x-hush-seal-key";

/** Takes the place of the key name in the context of a batch. Not a valid key name, so it never means a secret. */
export const SEAL_BATCH = "*";

/** A box made for one direction does not open in the other. */
type SealUse = "reveal" | "save" | "login";

type Bytes = Uint8Array<ArrayBuffer>;

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(text: string): Bytes {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("bad encoding");
  const s = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function concat(a: Uint8Array, b: Uint8Array): Bytes {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

const importPoint = (point: Bytes) => {
  if (point.length !== POINT_BYTES) throw new Error("bad key");
  // Refuses points that are not on the curve.
  return crypto.subtle.importKey("raw", point, CURVE, false, []);
};
const exportPoint = async (key: CryptoKey): Promise<Bytes> => new Uint8Array(await crypto.subtle.exportKey("raw", key));

async function sharedKey(mine: CryptoKey, theirs: CryptoKey, salt: Bytes, label: string, use: "encrypt" | "decrypt") {
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine, 256);
  const base = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const info = new TextEncoder().encode(`hush/${label}`);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    [use],
  );
}

/** Which secret a box is for. A box for one secret does not open as another. */
export const sealContext = (t: { org: string; project: string; env: string; key: string }): string =>
  [t.org, t.project, t.env, t.key].join("/");

/** For values sent through a link that asks for keys. The colon keeps it apart from every secret's context. */
export const keyRequestContext = (id: string): string => `ask:${id}`;

const labelFor = (use: SealUse, context: string) => `${use}/${VERSION}|${context}`;

/** Throws when `publicKey` is not a valid key. */
export async function sealValue(
  value: string,
  publicKey: string,
  context: string,
  use: SealUse = "reveal",
): Promise<string> {
  const theirPoint = fromBase64Url(publicKey);
  const theirs = await importPoint(theirPoint);
  const pair = await crypto.subtle.generateKey(CURVE, false, ["deriveBits"]);
  const myPoint = await exportPoint(pair.publicKey);
  const key = await sharedKey(pair.privateKey, theirs, concat(myPoint, theirPoint), labelFor(use, context), "encrypt");

  const text = new TextEncoder().encode(value);
  const padded = new Uint8Array(Math.ceil((text.length + 4) / PAD) * PAD);
  new DataView(padded.buffer).setUint32(0, text.length);
  padded.set(text, 4);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, padded));
  return [VERSION, toBase64Url(myPoint), toBase64Url(iv), toBase64Url(box)].join(".");
}

/** The private key stays in this process or tab and cannot be read out, even by scripts. A tab makes one per value. */
export async function createSealOpener(use: SealUse = "reveal"): Promise<{
  publicKey: string;
  open: (sealed: string, context: string) => Promise<string>;
}> {
  const pair = await crypto.subtle.generateKey(CURVE, false, ["deriveBits"]);
  const myPoint = await exportPoint(pair.publicKey);
  return {
    publicKey: toBase64Url(myPoint),
    async open(sealed, context) {
      const [version, point = "", iv = "", box = "", ...rest] = sealed.split(".");
      if (version !== VERSION || rest.length > 0) throw new Error("bad box");
      const theirPoint = fromBase64Url(point);
      const theirs = await importPoint(theirPoint);
      const key = await sharedKey(
        pair.privateKey,
        theirs,
        concat(theirPoint, myPoint),
        labelFor(use, context),
        "decrypt",
      );
      const padded = new Uint8Array(
        await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(iv) }, key, fromBase64Url(box)),
      );
      const length = new DataView(padded.buffer).getUint32(0);
      if (length > padded.length - 4) throw new Error("bad box");
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(padded.subarray(4, 4 + length));
    },
  };
}
