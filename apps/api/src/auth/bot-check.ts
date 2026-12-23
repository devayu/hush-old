export type BotCheckResult = "human" | "refused" | "unavailable";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare Turnstile. Each token works once and for five minutes. Fails closed. */
export async function checkTurnstile(secret: string, token: string | undefined): Promise<BotCheckResult> {
  if (!token || token.length > 2048) return "refused";
  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    const body = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (body.success) return "human";
    // Wrong or missing secret, or trouble at Cloudflare: not the visitor's fault.
    return body["error-codes"]?.some((c) => c.endsWith("-input-secret") || c === "internal-error")
      ? "unavailable"
      : "refused";
  } catch {
    return "unavailable";
  }
}
