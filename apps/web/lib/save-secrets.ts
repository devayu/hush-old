import { SEAL_BATCH, type SecretBatchResponse, type SecretWriteResponse, sealContext, sealValue } from "@hush/shared";
import {
  batchSecretsAction,
  type EnvTarget,
  putSecretAction,
  sealKeyAction,
} from "@/app/(app)/[org]/[project]/actions";
import type { ActionResult } from "./action-result";

/**
 * Values are locked here, in the tab, to a key only the API can use. The web server passes on a box it cannot
 * open. Always save through these two, never through the actions themselves.
 */
async function sealed<T>(
  target: EnvTarget,
  key: string,
  body: unknown,
  send: (box: string) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  const k = await sealKeyAction();
  if (!k.ok) return k;
  return send(await sealValue(JSON.stringify(body), k.data.publicKey, sealContext({ ...target, key }), "save"));
}

export function saveSecret(
  target: EnvTarget,
  key: string,
  value: string,
  ifMatch?: number,
): Promise<ActionResult<SecretWriteResponse>> {
  return sealed(target, key, { value }, (box) => putSecretAction(target, key, box, ifMatch));
}

/** `createOnly`: the API answers 409 and writes nothing if any key already exists. */
export function saveSecrets(
  target: EnvTarget,
  upsert: Record<string, string>,
  opts: { createOnly?: boolean } = {},
): Promise<ActionResult<SecretBatchResponse>> {
  return sealed(target, SEAL_BATCH, { upsert, createOnly: opts.createOnly }, (box) =>
    batchSecretsAction(target, { sealed: box }),
  );
}
