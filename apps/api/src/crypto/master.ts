import { openRaw, sealRaw } from "./envelope";
import { type Keyring, KeyringError } from "./keyring";
import { type KmsConfig, kmsMaster } from "./kms";

/** Locks and unlocks environment keys. Either a key this process holds, or one that stays inside a key service. */
export type MasterKey = {
  id: string;
  /** True when every call is a network request. */
  remote: boolean;
  wrap(plaintext: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
  /** Throws `DecryptError` when the blob or its context is wrong, `KeyServiceError` when the key can't be used now. */
  unwrap(blob: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
};

export type MasterKeys = {
  /** Locks everything new. */
  primary: MasterKey;
  byId: Map<string, MasterKey>;
  /** Local master keys. Rows written before environment keys existed are locked by these directly. */
  local: Keyring;
  /** Public recovery key. Its private half is kept off every server. */
  recovery?: string;
  /** Private recovery key. Only set while recovering, never in the running API. */
  recoveryPrivate?: string;
};

export function localMaster(id: string, key: Uint8Array): MasterKey {
  return {
    id,
    remote: false,
    wrap: async (plaintext, aad) => sealRaw(key, plaintext, aad),
    unwrap: async (blob, aad) => openRaw(key, blob, aad),
  };
}

export function masterKeys(config: { masterKeys?: Keyring; kms?: KmsConfig; recoveryKey?: string }): MasterKeys {
  const local = config.masterKeys ?? { primaryId: "", keys: new Map<string, Uint8Array>() };
  const byId = new Map<string, MasterKey>();
  for (const [id, key] of local.keys) byId.set(id, localMaster(id, key));
  const kms = config.kms && kmsMaster(config.kms);
  if (kms) byId.set(kms.id, kms);
  const primary = kms ?? byId.get(local.primaryId);
  if (!primary) throw new KeyringError("no master key configured");
  return { primary, byId, local, recovery: config.recoveryKey };
}
