import { z } from "zod";
import { LIMITS, RESERVED_KEY_PREFIX, SECRET_KEY_RE, SLUG_RE } from "./names";
import { AUDIT_GROUPS } from "./types";

export const slugSchema = z.string().regex(SLUG_RE, "Use lowercase letters, digits and dashes.");

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, "Name is required.")
  .max(120, "Name must be at most 120 characters.");

export const secretKeySchema = z
  .string()
  .regex(SECRET_KEY_RE, "Use uppercase letters, digits and underscores; do not start with a digit.")
  .refine((k) => !k.startsWith(RESERVED_KEY_PREFIX), `Keys starting with ${RESERVED_KEY_PREFIX} are reserved.`);

export const secretValueSchema = z
  .string()
  .refine((v) => new TextEncoder().encode(v).byteLength <= LIMITS.valueMaxBytes, "Value is larger than 64 KiB.");

export const createProjectSchema = z.object({
  slug: slugSchema,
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

/** Turning alerts off needs proof of identity; turning them on does not. */
export const updateTokenSchema = z.object({ alerts: z.boolean(), ...confirmSchema.shape });

export const auditGroupSchema = z.enum(AUDIT_GROUPS);

export const auditQuerySchema = z.object({
  group: auditGroupSchema.optional(),
  project: slugSchema.optional(),
  cursor: z.string().min(1).max(128).optional(),
  limit: z
    .string()
    .regex(/^\d+$/, "Limit must be an integer between 1 and 100.")
    .transform((s) => Number.parseInt(s, 10))
    .pipe(z.number().int().min(1, "Limit must be between 1 and 100.").max(100, "Limit must be between 1 and 100."))
    .optional(),
});
