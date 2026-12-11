import { z } from "zod";
import { LIMITS, RESERVED_KEY_PREFIX, SECRET_KEY_RE, SLUG_RE } from "./names";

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
