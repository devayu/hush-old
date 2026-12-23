export type AuthFailure = { status: number; code: string; retryAfterSeconds?: number };
export type AuthResult<T> = { ok: true; data: T } | { ok: false; error: AuthFailure };

type FailureBody = { code?: string; error?: { code?: string; retryAfterSeconds?: number } } | null;

/** POST to `/api/auth/*` on this origin. */
export const postAuth = <T = unknown>(path: string, body: Record<string, unknown>) =>
  callAuth<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const getAuth = <T = unknown>(path: string) => callAuth<T>(path, {});

/** Better Auth sends `{code}`; our API sends `{error:{code}}`. */
async function callAuth<T>(path: string, init: RequestInit): Promise<AuthResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/auth${path}`, { ...init, cache: "no-store" });
  } catch {
    return { ok: false, error: { status: 503, code: "api_unreachable" } };
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (res.ok) return { ok: true, data: data as T };
  const failure = data as FailureBody;
  const code = failure?.error?.code ?? failure?.code ?? "";
  if (res.status === 429 || code === "rate_limited") {
    const header = Number(res.headers.get("x-retry-after") ?? res.headers.get("retry-after"));
    const retryAfterSeconds = failure?.error?.retryAfterSeconds ?? (header > 0 ? header : 60);
    return { ok: false, error: { status: 429, code: "rate_limited", retryAfterSeconds } };
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    return {
      ok: false,
      error: { status: res.status, code: code === "kek_unavailable" ? code : "api_unreachable" },
    };
  }
  return { ok: false, error: { status: res.status, code } };
}

/** What each `?error=` from the GitHub redirect means to the person who clicked. */
export function githubErrorMessage(code: string): string {
  switch (code) {
    case "account_not_linked":
      return "An account with this email already exists. Sign in with your password, then connect GitHub from the account menu.";
    case "account_already_linked_to_different_user":
      return "That GitHub account is connected to a different hush account.";
    case "signup_closed":
    case "signup_disabled":
      return "No hush account uses this GitHub account, and new sign-ups are closed.";
    case "github_email_unverified":
    case "unable_to_link_account":
      return "Verify your email address on GitHub, then try again.";
    case "user_disabled":
      return "This account is disabled. Ask the server administrator to re-enable it.";
    case "access_denied":
      return "You cancelled on GitHub. Nothing was changed.";
    default:
      return "GitHub didn't finish. Try again.";
  }
}
