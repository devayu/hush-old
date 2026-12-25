"use server";

import type { KeyRequestOpened } from "@hush/shared";
import type { ActionResult } from "@/lib/action-result";
import { apiFetch } from "@/lib/api";
import { apiSend, run } from "@/lib/run-action";

/**
 * For the page behind a link that asks for keys. The secret comes from after the `#` in the address, so it travels in
 * the body of these requests only. Values are locked in the tab: this server passes on a box it cannot open.
 */
export async function openRequestAction(secret: string): Promise<ActionResult<KeyRequestOpened>> {
  return run(() => apiFetch<KeyRequestOpened>("/key-requests/open", { method: "POST", body: { secret } }));
}

export async function sendKeysAction(secret: string, sealed: string): Promise<ActionResult<null>> {
  return run(() => apiSend("/key-requests/fill", { method: "POST", body: { secret, sealed } }));
}

export async function reportRequestAction(secret: string): Promise<ActionResult<null>> {
  return run(() => apiSend("/key-requests/report", { method: "POST", body: { secret } }));
}
