import { sql } from "drizzle-orm";
import { blob, check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const ts = (name: string) => integer(name, { mode: "timestamp_ms" });
const bin = (name: string) => blob(name, { mode: "buffer" });

// ---------- B1. Identity (Better Auth owned, our names) ----------

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
  disabledAt: ts("disabled_at"),
  twoFactorEnabled: integer("two_factor_enabled", { mode: "boolean" }).notNull().default(false),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/** Authenticator setup. `secret` and `backupCodes` are encrypted with BETTER_AUTH_SECRET by Better Auth. */
export const twoFactor = sqliteTable("two_factor", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  secret: text("secret").notNull(),
  backupCodes: text("backup_codes").notNull(),
  verified: integer("verified", { mode: "boolean" }).notNull().default(false),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
});

/** Public keys only. Column names on the left are the ones Better Auth's passkey plugin looks up. */
export const passkey = sqliteTable(
  "passkey",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    credentialID: text("credential_id").notNull().unique(),
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: integer("backed_up", { mode: "boolean" }).notNull(),
    transports: text("transports"),
    aaguid: text("aaguid"),
    createdAt: ts("created_at").notNull(),
    lastUsedAt: ts("last_used_at"),
  },
  (t) => [index("passkey_user_id_idx").on(t.userId)],
);

// ---------- B2. Tenancy and resources ----------

export const orgs = sqliteTable("orgs", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  plan: text("plan").notNull().default("free"),
  createdAt: ts("created_at").notNull(),
  deletedAt: ts("deleted_at"),
});

export const orgMembers = sqliteTable(
  "org_members",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "admin", "member", "viewer"] }).notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.userId] }),
    index("org_members_user_idx").on(t.userId),
    check("org_members_role_check", sql`${t.role} in ('owner','admin','member','viewer')`),
  ],
);

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
    secretsUpdatedAt: ts("secrets_updated_at").notNull(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [uniqueIndex("projects_org_slug_live_idx").on(t.orgId, t.slug).where(sql`${t.deletedAt} is null`)],
);

export const projectMembers = sqliteTable(
  "project_members",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["admin", "member", "viewer"] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    check("project_members_role_check", sql`${t.role} in ('admin','member','viewer')`),
  ],
);

export const environments = sqliteTable(
  "environments",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    revision: integer("revision").notNull().default(0),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [uniqueIndex("environments_project_slug_idx").on(t.projectId, t.slug)],
);

const actorType = (name: string) => text(name, { enum: ["user", "token", "system"] });

export const secrets = sqliteTable(
  "secrets",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    projectId: text("project_id").notNull(),
    environmentId: text("environment_id")
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    version: integer("version").notNull(),
    ciphertext: bin("ciphertext").notNull(),
    wrappedDek: bin("wrapped_dek").notNull(),
    kekId: text("kek_id").notNull(),
    encAlg: integer("enc_alg").notNull().default(1),
    createdByType: actorType("created_by_type").notNull(),
    createdById: text("created_by_id"),
    createdByName: text("created_by_name").notNull(),
    updatedByType: actorType("updated_by_type").notNull(),
    updatedById: text("updated_by_id"),
    updatedByName: text("updated_by_name").notNull(),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("secrets_env_key_idx").on(t.environmentId, t.key),
    index("secrets_kek_idx").on(t.kekId),
    index("secrets_stats_idx").on(t.orgId, t.projectId, t.environmentId, t.key),
    check("secrets_created_by_type_check", sql`${t.createdByType} in ('user','token','system')`),
    check("secrets_updated_by_type_check", sql`${t.updatedByType} in ('user','token','system')`),
  ],
);

/** One key per environment, locked by the master key and, separately, by the offline recovery key. */
export const environmentKeys = sqliteTable("environment_keys", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  environmentId: text("environment_id")
    .notNull()
    .unique()
    .references(() => environments.id, { onDelete: "cascade" }),
  masterKeyId: text("master_key_id").notNull(),
  wrappedKey: bin("wrapped_key").notNull(),
  recoveryKeyId: text("recovery_key_id"),
  recoveryWrappedKey: bin("recovery_wrapped_key"),
  createdAt: ts("created_at").notNull(),
});

export const secretVersions = sqliteTable(
  "secret_versions",
  {
    id: text("id").primaryKey(),
    secretId: text("secret_id").notNull(),
    orgId: text("org_id").notNull(),
    projectId: text("project_id").notNull(),
    environmentId: text("environment_id")
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    version: integer("version").notNull(),
    ciphertext: bin("ciphertext").notNull(),
    wrappedDek: bin("wrapped_dek").notNull(),
    kekId: text("kek_id").notNull(),
    encAlg: integer("enc_alg").notNull(),
    deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
    createdByType: actorType("created_by_type").notNull(),
    createdById: text("created_by_id"),
    createdByName: text("created_by_name").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [
    index("secret_versions_env_key_version_idx").on(t.environmentId, t.key, t.version),
    index("secret_versions_kek_idx").on(t.kekId),
    check("secret_versions_created_by_type_check", sql`${t.createdByType} in ('user','token','system')`),
  ],
);

export const apiTokens = sqliteTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    displayPrefix: text("display_prefix").notNull(),
    scope: text("scope", { enum: ["read", "write"] }).notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    environmentId: text("environment_id").references(() => environments.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at"),
    lastUsedAt: ts("last_used_at"),
    lastUsedIp: text("last_used_ip"),
    alerts: integer("alerts", { mode: "boolean" }).notNull().default(true),
    createdAt: ts("created_at").notNull(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [check("api_tokens_scope_check", sql`${t.scope} in ('read','write')`)],
);

/** Networks a token has been used from. A use from any other one is reported. See `services/alerts.ts`. */
export const tokenNetworks = sqliteTable(
  "token_networks",
  {
    tokenId: text("token_id")
      .notNull()
      .references(() => apiTokens.id, { onDelete: "cascade" }),
    network: text("network").notNull(),
    firstSeenAt: ts("first_seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.network] })],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    actorType: text("actor_type", { enum: ["user", "token", "system", "anonymous"] }).notNull(),
    actorId: text("actor_id"),
    actorName: text("actor_name"),
    actorTokenPrefix: text("actor_token_prefix"),
    action: text("action").notNull(),
    actionGroup: text("action_group").notNull(),
    projectId: text("project_id"),
    environmentId: text("environment_id"),
    projectSlug: text("project_slug"),
    environmentSlug: text("environment_slug"),
    secretKey: text("secret_key"),
    target: text("target"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    requestId: text("request_id"),
    metadata: text("metadata"),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [
    index("audit_org_id_idx").on(t.orgId, sql`${t.id} desc`),
    index("audit_org_group_id_idx").on(t.orgId, t.actionGroup, sql`${t.id} desc`),
    check("audit_actor_type_check", sql`${t.actorType} in ('user','token','system','anonymous')`),
  ],
);

export const kekCanary = sqliteTable("kek_canary", {
  kekId: text("kek_id").primaryKey(),
  ciphertext: bin("ciphertext").notNull(),
  createdAt: ts("created_at").notNull(),
});
