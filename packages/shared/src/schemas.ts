import { z } from "zod";
import { LIMITS, RESERVED_KEY_PREFIX, SECRET_KEY_RE, SLUG_RE } from "./names";

export const slugSchema = z.string().regex(SLUG_RE, "Use lowercase letters, digits and dashes.");

export const secretKeySchema = z
  .string()
  .regex(SECRET_KEY_RE, "Use uppercase letters, digits and underscores; do not start with a digit.")
  .refine((k) => !k.startsWith(RESERVED_KEY_PREFIX), `Keys starting with ${RESERVED_KEY_PREFIX} are reserved.`);

export const secretValueSchema = z
  .string()
  .refine((v) => new TextEncoder().encode(v).byteLength <= LIMITS.valueMaxBytes, "Value is larger than 64 KiB.");
