import { z } from "zod";
import { LIMITS, RESERVED_KEY_PREFIX, RESERVED_PROJECT_SLUGS, SECRET_KEY_RE, SHARED_PROJECT, SLUG_RE } from "./names";
import { AUDIT_GROUPS } from "./types";

// Zod tries `eval` for speed. The dashboard forbids it, and each attempt is reported as a policy violation.
z.config({ jitless: true });

export const slugSchema = z.string().regex(SLUG_RE, "Use lowercase letters, digits and dashes.");

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, "Name is required.")
  .max(120, "Name must be at most 120 characters.")
  // Names end up in terminals, where these could move the cursor and hide a line.
  .regex(/^[^\p{Cc}\p{Bidi_Control}]*$/u, "Name can't contain control characters.");

export const secretKeySchema = z
  .string()
  .regex(SECRET_KEY_RE, "Use uppercase letters, digits and underscores; do not start with a digit.")
  .refine((k) => !k.startsWith(RESERVED_KEY_PREFIX), `Keys starting with ${RESERVED_KEY_PREFIX} are reserved.`);

export const secretValueSchema = z
  .string()
  .refine((v) => new TextEncoder().encode(v).byteLength <= LIMITS.valueMaxBytes, "Value is larger than 64 KiB.");

export const createProjectSchema = z.object({
  slug: slugSchema.refine((s) => !RESERVED_PROJECT_SLUGS.includes(s), "hush uses that name for one of its own pages."),
  name: displayNameSchema,
});

export const updateProjectSchema = z.object({
  name: displayNameSchema,
});

export const createEnvSchema = z.object({
  slug: slugSchema,
  name: displayNameSchema,
});

export const putSecretSchema = z.object({
  value: secretValueSchema,
});

/** What a browser sends instead of either write body: the same JSON, locked to the API's key. */
export const sealedBodySchema = z.object({ sealed: z.string().min(1) });

export const restoreSecretSchema = z.object({
  version: z.number().int().positive("Version must be a positive integer."),
});

export const batchSecretsSchema = z
  .object({
    upsert: z.record(secretKeySchema, secretValueSchema).optional().default({}),
    delete: z.array(secretKeySchema).optional().default([]),
    /** Create-only: 409 and nothing written if any upsert key already exists. */
    createOnly: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    const upsertKeys = Object.keys(data.upsert);
    const deleteSet = new Set(data.delete);
    for (const k of upsertKeys) {
      if (deleteSet.has(k)) {
        ctx.addIssue({
          code: "custom",
          path: ["delete"],
          message: `Key ${k} cannot appear in both upsert and delete.`,
        });
      }
    }
    if (upsertKeys.length + deleteSet.size > LIMITS.batchMaxKeys) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: `Batch may contain at most ${LIMITS.batchMaxKeys} keys.`,
      });
    }
  });

export const copySecretsSchema = z.object({
  fromProject: slugSchema,
  fromEnv: slugSchema,
  overwrite: z.boolean().optional().default(false),
});

export const linkSecretsSchema = z.object({
  links: z
    .array(
      z.object({
        /** The name in this environment. */
        key: secretKeySchema,
        /** The shared key it takes its value from. */
        shared: z.object({ key: secretKeySchema, env: slugSchema }),
      }),
    )
    .min(1)
    .max(100, "Link at most 100 keys at a time."),
  /** Puts a link in the place of a value or another link. Without it such a key is a 409 and nothing changes. */
  replace: z.boolean().optional().default(false),
});

export const askKeysSchema = z.object({
  keys: z
    .array(secretKeySchema)
    .min(1, "Name at least one key.")
    .max(LIMITS.keysPerRequest, `Ask for at most ${LIMITS.keysPerRequest} keys at a time.`)
    .refine((keys) => new Set(keys).size === keys.length, "Name each key once."),
});

const requestSecretSchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
export const openKeyRequestSchema = z.object({ secret: requestSecretSchema });
export const fillKeyRequestSchema = z.object({ secret: requestSecretSchema, sealed: z.string().min(1) });
/** Inside the box. */
export const keyRequestValuesSchema = z.object({
  values: z
    .record(secretKeySchema, secretValueSchema)
    .refine((v) => Object.keys(v).length > 0, "Enter at least one value."),
});

export const tokenScopeSchema = z.enum(["read", "write"]);

/** What a browser returns after someone uses a passkey. The API verifies every field it relies on. */
export const passkeyResponseSchema = z.record(z.string(), z.unknown());

/** Proof that the signed-in user is present: a passkey, a password, or a code when an authenticator is set up. */
export const confirmSchema = z.object({
  password: z.string().max(1024).optional(),
  code: z.string().max(64).optional(),
  passkey: passkeyResponseSchema.optional(),
});

export const addPasskeySchema = z.object({ response: passkeyResponseSchema });

export const createTokenSchema = z
  .object({
    name: displayNameSchema,
    scope: tokenScopeSchema,
    project: slugSchema.nullish(),
    env: slugSchema.nullish(),
    expiresInDays: z
      .number()
      .int("Expiry must be a whole number of days.")
      .min(1, "Expiry must be at least 1 day.")
      .max(3650, "Expiry must be at most 3650 days.")
      .nullish(),
    /** For short jobs. Wins over `expiresInDays`, which clients also send so an older API still sets an expiry. */
    expiresInHours: z
      .number()
      .int("Expiry must be a whole number of hours.")
      .min(1, "Expiry must be at least 1 hour.")
      .max(168, "Expiry must be at most 168 hours. Use days for longer.")
      .nullish(),
    /** Only a signed-in user may turn alerts off. */
    alerts: z.boolean().optional().default(true),
    /** Required for sessions, ignored for API tokens. */
    ...confirmSchema.shape,
  })
  .superRefine((data, ctx) => {
    if (data.env && !data.project) {
      ctx.addIssue({
        code: "custom",
        path: ["env"],
        message: "Environment restriction requires a project.",
      });
    }
  });

/** What a computer sends to start signing in through the browser. `publicKey` is the key its token will be locked to. */
export const startCliLoginSchema = z.object({
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/, "Invalid key."),
  device: z.string().max(255),
});

export const pollCliLoginSchema = z.object({ secret: z.string().min(1).max(128) });

export const approveCliLoginSchema = z.object({ scope: tokenScopeSchema, ...confirmSchema.shape });

/** Turning alerts off needs proof of identity; turning them on does not. */
export const updateTokenSchema = z.object({ alerts: z.boolean(), ...confirmSchema.shape });

/** What Vercel sends back after someone installs the integration. */
export const completeVercelSchema = z.object({
  code: z.string().min(1).max(512),
  state: z.string().min(1).max(512),
});

export const updateVercelSchema = z.object({ addNew: z.boolean() });

const vercelIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "Invalid Vercel project.");

export const importVercelSchema = z.object({ projects: z.array(vercelIdSchema).min(1).max(LIMITS.projectsPerOrg) });

/** Which hush environment feeds each Vercel target. Null leaves that target alone. */
export const linkVercelSchema = z.object({
  vercelProject: vercelIdSchema,
  targets: z
    .object({
      production: slugSchema.nullable(),
      preview: slugSchema.nullable(),
      development: slugSchema.nullable(),
    })
    .refine((t) => Object.values(t).some(Boolean), "Choose an environment for at least one target."),
  /** Only says what would change in Vercel. */
  dryRun: z.boolean().optional().default(false),
});

export const auditGroupSchema = z.enum(AUDIT_GROUPS);

export const auditQuerySchema = z.object({
  group: auditGroupSchema.optional(),
  project: slugSchema.or(z.literal(SHARED_PROJECT)).optional(),
  cursor: z.string().min(1).max(128).optional(),
  limit: z
    .string()
    .regex(/^\d+$/, "Limit must be an integer between 1 and 100.")
    .transform((s) => Number.parseInt(s, 10))
    .pipe(z.number().int().min(1, "Limit must be between 1 and 100.").max(100, "Limit must be between 1 and 100."))
    .optional(),
});
