/** Every error code the API can send, plus the client-only `api_unreachable`. */
export const ERROR_CODES = [
  "validation_failed",
  "unauthenticated",
  "forbidden",
  "user_disabled",
  "signup_closed",
  "not_found",
  "conflict",
  "precondition_failed",
  "rate_limited",
  "internal",
  "kek_unavailable",
  // Client-only: synthesised by apiFetch / the CLI, never sent by the API.
  "api_unreachable",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ErrorDetail = { path: string; message: string };

export type ErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: ErrorDetail[];
    retryAfterSeconds?: number;
  };
};

export function isErrorBody(v: unknown): v is ErrorBody {
  if (typeof v !== "object" || v === null) return false;
  const e = (v as { error?: unknown }).error;
  return (
    typeof e === "object" &&
    e !== null &&
    typeof (e as { code?: unknown }).code === "string" &&
    typeof (e as { message?: unknown }).message === "string"
  );
}

export const AUDIT_ACTIONS = {
  "project.create": "writes",
  "project.update": "writes",
  "project.delete": "writes",
  "env.create": "writes",
  "env.delete": "writes",
  "secret.create": "writes",
  "secret.update": "writes",
  "secret.delete": "writes",
  "secret.restore": "writes",
  "secrets.batch": "writes",
  "secrets.copy": "writes",
  "kek.rotate": "writes",
  "secret.reveal": "reveals",
  "secrets.export": "reveals",
  "auth.login": "auth",
  "auth.login_failed": "auth",
  "auth.login_disabled": "auth",
  "auth.logout": "auth",
  "auth.password_change": "auth",
  "user.disable": "auth",
  "user.password_set": "auth",
  "token.create": "tokens",
  "token.revoke": "tokens",
  "token.auth_failed": "tokens",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export type AuditGroup = (typeof AUDIT_ACTIONS)[AuditAction];

export type HealthResponse = {
  ok: boolean;
  db: boolean;
  kek: boolean;
  version: string;
  uptimeSeconds: number;
};

export type Role = "owner" | "admin" | "member" | "viewer";

export type MeResponse = {
  user: { id: string; email: string; name: string };
  orgs: { id: string; slug: string; name: string; role: Role }[];
  token: {
    id: string;
    name: string;
    scope: "read" | "write";
    projectSlug: string | null;
    envSlug: string | null;
  } | null;
};

/** `GET E/export` body: flat KEY -> value map, keys sorted. */
export type ExportResponse = Record<string, string>;
