import type { ErrorDetail } from "@hush/shared";
import type { Context } from "hono";
import type { z } from "zod";
import { HttpError } from "../errors";

function zodIssuesToDetails(issues: z.core.$ZodIssue[]): ErrorDetail[] {
  const details: ErrorDetail[] = [];
  for (const issue of issues) {
    const path = issue.path.map(String).join(".");
    if (issue.code === "invalid_key" && "issues" in issue && Array.isArray(issue.issues) && issue.issues.length > 0) {
      const inner = issue.issues[0];
      details.push({ path, message: inner?.message ?? issue.message });
    } else {
      details.push({ path, message: issue.message });
    }
  }
  return details;
}

/** Parse and validate a JSON request body. Never includes raw input values in error details. */
export async function parseJson<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  return parseBody(await c.req.text(), schema);
}

/** The same for JSON text that is already here. */
export function parseBody<T>(text: string, schema: z.ZodType<T>): T {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, "validation_failed", "Invalid JSON body.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = zodIssuesToDetails(parsed.error.issues);
    throw new HttpError(400, "validation_failed", details[0]?.message ?? "Validation failed.", details);
  }
  return parsed.data;
}

/** Validate a single string parameter (such as `:key`). Never includes secret values. */
export function parseValue<T>(value: unknown, schema: z.ZodType<T>, fieldName: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const details = zodIssuesToDetails(parsed.error.issues).map((d) => ({
      path: d.path || fieldName,
      message: d.message,
    }));
    throw new HttpError(400, "validation_failed", details[0]?.message ?? "Validation failed.", details);
  }
  return parsed.data;
}

/** Parse and validate query parameters against a Zod schema. Empty strings are treated as omitted. */
export function parseQuery<T>(c: Context, schema: z.ZodType<T>): T {
  const raw: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(c.req.query())) {
    raw[k] = v === "" ? undefined : v;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = zodIssuesToDetails(parsed.error.issues);
    throw new HttpError(400, "validation_failed", details[0]?.message ?? "Validation failed.", details);
  }
  return parsed.data;
}
