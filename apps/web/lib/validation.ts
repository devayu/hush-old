import { SLUG_RE } from "@hush/shared";

export const PASSWORD_MIN_LENGTH = 12;

export type PasswordErrors = Partial<Record<"current" | "next" | "confirm", string>>;

/** Change-password checks, in field order. Better Auth enforces the same minimum server-side. */
export function validatePasswordChange(v: { current: string; next: string; confirm: string }): PasswordErrors {
  const errors: PasswordErrors = {};
  if (!v.current) errors.current = "Enter your current password.";
  if (v.next.length < PASSWORD_MIN_LENGTH) errors.next = "Use at least 12 characters.";
  else if (v.current && v.next === v.current) errors.next = "New password must differ from the current one.";
  if (!errors.next && v.confirm !== v.next) errors.confirm = "Passwords don't match.";
  return errors;
}

export const SLUG_MESSAGE = "Use a-z, 0-9 and hyphens, starting with a letter or digit. Max 63 characters.";

export const RESERVED_SLUG_MESSAGE = "hush uses this name for one of its own pages. Choose another.";

export type ProjectErrors = { name?: string; slug?: string };

/** Mirrors createProjectSchema (displayNameSchema + SLUG_RE) with the dashboard's copy. */
export function validateProject(name: string, slug: string): ProjectErrors {
  const errors: ProjectErrors = {};
  const n = name.trim();
  if (!n) errors.name = "Name is required.";
  else if (n.length > 120) errors.name = "Name must be at most 120 characters.";
  if (!slug || !SLUG_RE.test(slug)) errors.slug = SLUG_MESSAGE;
  return errors;
}
