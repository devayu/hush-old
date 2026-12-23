import {
  type AuthenticationResponseJSON,
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";

export type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON };

export type PasskeyResult<T> = { ok: true; response: T } | { ok: false; message: string };

const UNSUPPORTED = "This browser can't use passkeys.";

function explain(e: unknown): string {
  const { name, code } = e as { name?: string; code?: string };
  if (name === "InvalidStateError" || code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return "This device already has a passkey for your account.";
  }
  // Browsers give the same answer for "cancelled", "timed out" and "nothing found", so a site can't tell which.
  if (name === "NotAllowedError" || name === "AbortError") return "No passkey was used. Try again.";
  if (code === "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT") {
    return "That security key has no PIN or fingerprint set up. Set one up, then try again.";
  }
  return "Your browser couldn't use that passkey. Try again.";
}

async function ask<T>(run: () => Promise<T>): Promise<PasskeyResult<T>> {
  if (!browserSupportsWebAuthn()) return { ok: false, message: UNSUPPORTED };
  try {
    return { ok: true, response: await run() };
  } catch (e) {
    return { ok: false, message: explain(e) };
  }
}

/** Opens the browser's passkey prompt to sign in or to confirm a change. */
export const askPasskey = (
  optionsJSON: PublicKeyCredentialRequestOptionsJSON,
): Promise<PasskeyResult<AuthenticationResponseJSON>> => ask(() => startAuthentication({ optionsJSON }));

/** Opens the browser's prompt to make a new passkey. */
export const createPasskey = (
  optionsJSON: PublicKeyCredentialCreationOptionsJSON,
): Promise<PasskeyResult<RegistrationResponseJSON>> => ask(() => startRegistration({ optionsJSON }));
