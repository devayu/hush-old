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

/** Error details name the field and the problem, never the value: it can be a secret. */
function check<T>(value: unknown, schema: z.ZodType<T>, field = ""): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const details = zodIssuesToDetails(parsed.error.issues).map((d) => ({ ...d, path: d.path || field }));
  throw new HttpError(400, "validation_failed", details[0]?.message ?? "Validation failed.", details);
}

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
  return check(raw, schema);
}

/** A single string, such as the `:key` parameter. */
export function parseValue<T>(value: unknown, schema: z.ZodType<T>, field: string): T {
  return check(value, schema, field);
}

/** Empty query parameters count as left out. */
export function parseQuery<T>(c: Context, schema: z.ZodType<T>): T {
  const given = Object.entries(c.req.query()).map(([k, v]) => [k, v === "" ? undefined : v]);
  return check(Object.fromEntries(given), schema);
}
