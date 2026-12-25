import type { VercelLinkState } from "./vercel";

/** Every error code the API can send, plus the client-only `api_unreachable`. */
export const ERROR_CODES = [
  "validation_failed",
  "unauthenticated",
  "forbidden",
  "user_disabled",
  "invalid_password",
  "invalid_code",
  "invalid_passkey",
  "confirm_required",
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
  "secret.link": "writes",
  "secret.unlink": "writes",
  "keys.ask": "writes",
  "keys.ask_open": "writes",
  "keys.ask_fill": "writes",
  "keys.ask_cancel": "writes",
  "keys.ask_report": "writes",
  "kek.rotate": "writes",
  "vercel.connect": "writes",
  "vercel.disconnect": "writes",
  "vercel.link": "writes",
  "vercel.unlink": "writes",
  "vercel.redeploy": "writes",
  "secret.reveal": "reveals",
  "secrets.export": "reveals",
  "vercel.sync": "reveals",
  "auth.login": "auth",
  "auth.login_failed": "auth",
  "auth.login_disabled": "auth",
  "auth.logout": "auth",
  "auth.password_change": "auth",
  "auth.password_reset": "auth",
  "auth.two_factor_on": "auth",
  "auth.two_factor_off": "auth",
  "auth.two_factor_failed": "auth",
  "auth.backup_codes_new": "auth",
  "auth.github_connect": "auth",
  "auth.github_disconnect": "auth",
  "auth.passkey_add": "auth",
  "auth.passkey_remove": "auth",
  "user.create": "auth",
  "user.disable": "auth",
  "user.delete": "auth",
  "user.password_set": "auth",
  "user.two_factor_reset": "auth",
  "token.create": "tokens",
  "token.revoke": "tokens",
  "token.update": "tokens",
  "token.new_network": "tokens",
  "token.bulk_read": "tokens",
  "token.auth_failed": "tokens",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export type AuditGroup = (typeof AUDIT_ACTIONS)[AuditAction];

export const AUDIT_GROUPS = ["writes", "reveals", "auth", "tokens"] as const satisfies readonly AuditGroup[];

export type AuditActorType = "user" | "token" | "system" | "anonymous";

export const AUDIT_EVENT_KEYS = [
  "id",
  "at",
  "actorType",
  "actorName",
  "actorTokenPrefix",
  "action",
  "group",
  "projectSlug",
  "environmentSlug",
  "secretKey",
  "ip",
  "userAgent",
  "requestId",
  "metadata",
] as const;

export type AuditEvent = {
  id: string;
  at: string;
  actorType: AuditActorType;
  actorName: string | null;
  actorTokenPrefix: string | null;
  action: AuditAction;
  group: AuditGroup;
  projectSlug: string | null;
  environmentSlug: string | null;
  secretKey: string | null;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  metadata: Record<string, unknown> | null;
};

/** Answer to a computer that wants to sign in. It opens `url` and shows `code`, which the page shows too. */
export type CliLoginStarted = {
  id: string;
  /** Only this computer has it. Needed to ask how the request is going. */
  secret: string;
  code: string;
  url: string;
  expiresInSeconds: number;
  pollSeconds: number;
};

/** `sealed` holds a `CliLoginGrant` that only the computer that asked can open. */
export type CliLoginPoll =
  | { status: "pending" }
  | { status: "denied" }
  | { status: "expired" }
  | { status: "approved"; sealed: string };

export type CliLoginGrant = { token: string; tokenId: string; orgSlug: string; email: string };

/** What the approval page shows. `device` is the computer's own word for itself. */
export type CliLoginRequest = {
  code: string;
  device: string;
  ip: string | null;
  createdAt: string;
  status: "pending" | "approved" | "denied";
};

export const cliLoginContext = (id: string): string => `cli-login/${id}`;

export type AuditListResponse = {
  events: AuditEvent[];
  nextCursor: string | null;
};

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
  /** How this user signs in. Null for API tokens. */
  security: { twoFactor: boolean; password: boolean; github: boolean; passkey: boolean } | null;
};

export type PasskeyItem = {
  id: string;
  /** The password manager or device that holds it. */
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
};
export type PasskeyListResponse = { passkeys: PasskeyItem[] };

/** GET /auth-config (public): what the sign-in page may offer. */
export type AuthConfigResponse = {
  signup: boolean;
  github: boolean;
  email: boolean;
  /** Cloudflare Turnstile site key when sign-up checks for bots. */
  botCheck: string | null;
  /** Whether projects can be connected to Vercel. */
  vercel: boolean;
};

/** `GET E/export` body: flat KEY -> value map, keys sorted. */
export type ExportResponse = Record<string, string>;

export type ActorSnapshot = {
  type: "user" | "token" | "system";
  id: string | null;
  name: string;
};

export type ProjectEnvStat = {
  slug: string;
  name: string;
  position: number;
  secretCount: number;
  missingCount: number;
};

export type ProjectListItem = {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  envCount: number;
  secretCount: number;
  missingCount: number;
  envs: ProjectEnvStat[];
};

export type ProjectsListResponse = {
  projects: ProjectListItem[];
};

export type ProjectRecord = {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  secretsUpdatedAt: string;
};

export type EnvironmentRecord = {
  id: string;
  slug: string;
  name: string;
  position: number;
  revision: number;
};

export type ProjectDetailResponse = {
  project: ProjectRecord;
  environments: EnvironmentRecord[];
  /** Where this project's secrets go in Vercel. */
  vercel: VercelLinkState | null;
};

export type ProjectPatchResponse = {
  project: ProjectRecord;
};

export type EnvironmentCreateResponse = {
  environment: EnvironmentRecord;
};

export type MatrixEnvSummary = {
  slug: string;
  name: string;
  position: number;
  revision: number;
};

/** Where a linked key takes its value from. */
export type SharedSource = { key: string; env: string };

export type MatrixCell = {
  /** For a linked key, the version of the shared key. */
  version: number;
  updatedAt: string;
  updatedBy: ActorSnapshot;
  shared?: SharedSource;
};

export type MatrixKeyRow = {
  key: string;
  cells: Record<string, MatrixCell | null>;
  missingIn: string[];
};

export type MatrixResponse = {
  environments: MatrixEnvSummary[];
  keys: MatrixKeyRow[];
  missingByEnv: Record<string, string[]>;
};

export type SecretMetaItem = MatrixCell & { key: string };

/** `GET /v1/orgs/:org/shared` */
export type SharedKeysResponse = {
  environments: { slug: string; name: string }[];
  keys: SharedKeyItem[];
};

export type SharedKeyItem = {
  key: string;
  /** By environment. Null where the key has no value. */
  values: Record<string, MatrixCell | null>;
  usedBy: SharedKeyUse[];
  /** The last time an app, a person or Vercel got the value through a project. */
  lastRead: { at: string; project: string; env: string; by: string | null } | null;
};

/** `key` in `project`/`env` has the value that the shared key has in `sharedEnv`. */
export type SharedKeyUse = { project: string; env: string; key: string; sharedEnv: string };

/** `GET E/key-requests`: links that ask someone for keys and still work. */
export type KeyRequestItem = {
  id: string;
  keys: string[];
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  /** When someone first opened the link. */
  openedAt: string | null;
};
export type KeyRequestsResponse = { requests: KeyRequestItem[] };
/** `POST E/key-requests`. The address is in this answer only: hush keeps a hash of the secret in it. */
export type KeyRequestCreated = { id: string; url: string; expiresAt: string };
/** `POST /key-requests/open`: what the person with the link sees. */
export type KeyRequestOpened = {
  id: string;
  /** The address of the account that asks. */
  from: string;
  project: string;
  env: string;
  keys: string[];
  expiresAt: string;
  publicKey: string;
};

export type LinkSecretsResponse = { linked: string[]; unchanged: string[]; revision: number };

export type SecretsListResponse = {
  revision: number;
  secrets: SecretMetaItem[];
  missing: string[];
};

export type SecretRevealResponse = {
  key: string;
  value: string;
  version: number;
  updatedAt: string;
  updatedBy: ActorSnapshot;
};

/** `GET /v1/seal-key`: what a browser locks the values it saves to. */
export type SealKeyResponse = { publicKey: string };

/** What a signed-in browser gets instead: `value` locked to the key it sent. See `seal.ts`. */
export type SealedRevealResponse = Omit<SecretRevealResponse, "value"> & { sealed: string };

export type SecretWriteResponse = {
  key: string;
  version: number;
};

export type SecretVersionItem = {
  version: number;
  deleted: boolean;
  createdAt: string;
  createdBy: ActorSnapshot;
};

export type SecretVersionsResponse = {
  versions: SecretVersionItem[];
};

export type SecretBatchResponse = {
  created: string[];
  updated: string[];
  deleted: string[];
  revision: number;
};

export type SecretCopyResponse = {
  copied: string[];
  skipped: string[];
  revision: number;
};

export type TokenMeta = {
  id: string;
  name: string;
  displayPrefix: string;
  scope: "read" | "write";
  projectSlug: string | null;
  envSlug: string | null;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  createdAt: string;
  revokedAt: string | null;
  /** Email the owner about use from a new network or unusually broad reads. */
  alerts: boolean;
  /** The token that made this one, if a token did. Revoking that one revokes this one too. */
  parentId: string | null;
};

export type TokensListResponse = {
  tokens: TokenMeta[];
};

export type TokenCreateResponse = {
  token: string;
  meta: TokenMeta;
};

/** DELETE /v1/me/tokens. */
export type TokensRevokedResponse = { revoked: number };
