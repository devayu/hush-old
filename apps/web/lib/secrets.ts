import {
  type ActorSnapshot,
  LIMITS,
  type MatrixKeyRow,
  parseDotenv,
  RESERVED_KEY_PREFIX,
  SECRET_KEY_RE,
  type SharedKeyUse,
} from "@hush/shared";
import type { ActionError } from "./action-result";
import { formatDate, pad2 } from "./format";

export const KEY_MESSAGES = {
  required: "Enter a key name.",
  pattern: "Use A-Z, 0-9 and _ only, and don't start with a digit.",
  reserved: `Keys starting with ${RESERVED_KEY_PREFIX} are reserved.`,
  length: "Keys can be at most 256 characters.",
} as const;

export const VALUE_TOO_LARGE = "Values can be at most 64 KB.";

/** Lowercase ASCII letters become uppercase as you type; everything else is left for validation to reject. */
export function upperKey(raw: string): string {
  return raw.replace(/[a-z]+/g, (s) => s.toUpperCase());
}

/** Mirrors secretKeySchema with the dashboard's copy. Length is checked before the pattern. */
export function validateKey(key: string): string | undefined {
  if (!key) return KEY_MESSAGES.required;
  if (key.length > 256) return KEY_MESSAGES.length;
  if (!SECRET_KEY_RE.test(key)) return KEY_MESSAGES.pattern;
  if (key.startsWith(RESERVED_KEY_PREFIX)) return KEY_MESSAGES.reserved;
  return undefined;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function validateValue(value: string): string | undefined {
  return byteLength(value) > LIMITS.valueMaxBytes ? VALUE_TOO_LARGE : undefined;
}

export function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/**
 * `If-Match` version for create-only PUTs: the API sends 412 when the key already
 * exists. Versions start at 1, so 0 never matches a live row.
 */
export const CREATE_ONLY_VERSION = 0;

/** A create-only write lost the race: 412 from PUT `If-Match: "0"`, 409 from batch `createOnly`. */
export function isAlreadyExists(e: Pick<ActionError, "status" | "code">): boolean {
  return (e.status === 412 && e.code === "precondition_failed") || (e.status === 409 && e.code === "conflict");
}

/** Keys a create-only batch refused, from the 409's `details` (`path: "upsert.KEY"`). */
export function takenKeys(e: Pick<ActionError, "details">): string[] {
  return (e.details ?? []).filter((d) => d.path.startsWith("upsert.")).map((d) => d.path.slice("upsert.".length));
}

/** "Added 2 secrets to staging." or, if the server updated any, "Added 1 and updated 1 secret in staging." */
export function fillResultMessage(env: string, res: { created: string[]; updated: string[] }): string {
  const added = res.created.length;
  const updated = res.updated.length;
  if (updated === 0) return `Added ${plural(added, "secret", "secrets")} to ${env}.`;
  if (added === 0) return `Updated ${plural(updated, "secret", "secrets")} in ${env}.`;
  return `Added ${added.toLocaleString("en-US")} and updated ${plural(updated, "secret", "secrets")} in ${env}.`;
}

export type MatrixSort = "missing" | "az";

const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** "Missing first" puts rows with any missing env on top, then A-Z inside each group. */
export function sortMatrixRows(rows: MatrixKeyRow[], sort: MatrixSort): MatrixKeyRow[] {
  const out = [...rows].sort(byKey);
  if (sort === "az") return out;
  return out.sort((a, b) => Number(b.missingIn.length > 0) - Number(a.missingIn.length > 0));
}

type CellState = "set" | "missing" | "no-access";

export function cellState(row: MatrixKeyRow, env: string): CellState {
  if (!(env in row.cells)) return "no-access";
  return row.cells[env] ? "set" : "missing";
}

/** "9 Dec 2026 14:02" (local time). */
export function shortTimestamp(iso: string): string {
  const d = new Date(iso);
  return `${formatDate(iso)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function ageParts(iso: string, now: number): { n: number; unit: "m" | "h" | "d" } | null {
  const min = Math.floor(Math.max(0, now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return null;
  if (min < 60) return { n: min, unit: "m" };
  const h = Math.floor(min / 60);
  if (h < 24) return { n: h, unit: "h" };
  return { n: Math.floor(h / 24), unit: "d" };
}

/** Matrix cell age: "now", "5m", "2h", "3d"; dates past 30 days. */
export function compactAge(iso: string, now: number = Date.now()): string {
  const p = ageParts(iso, now);
  if (!p) return "now";
  if (p.unit === "d" && p.n >= 30) return formatDate(iso);
  return `${p.n}${p.unit}`;
}

/** Spoken age for accessible names: "just now", "5 minutes ago", "2 days ago". */
export function spokenAge(iso: string, now: number = Date.now()): string {
  const p = ageParts(iso, now);
  if (!p) return "just now";
  if (p.unit === "d" && p.n >= 30) return `on ${formatDate(iso)}`;
  const word = { m: "minute", h: "hour", d: "day" }[p.unit];
  return `${p.n} ${word}${p.n === 1 ? "" : "s"} ago`;
}

export function actorName(a: ActorSnapshot): string {
  return a.name || "system";
}

/** First line plus how many more lines a value has (for the "+3 lines" hint). */
export function valueLines(value: string): { first: string; more: number } {
  const lines = value.split(/\r\n|\r|\n/);
  return { first: lines[0] ?? "", more: lines.length - 1 };
}

type ImportStatus = "new" | "overwrite" | "skipped" | "invalid";

export type ImportRow = {
  key: string;
  line: number;
  status: ImportStatus;
  /** Live version the import would replace or skip. */
  version?: number;
  /** It comes from a shared key, so it is skipped even when overwriting. */
  linked?: boolean;
  error?: string;
  value: string;
};

type ImportPreview = {
  rows: ImportRow[];
  counts: Record<ImportStatus, number>;
  /** Keys that would be sent (new + overwrite). */
  upsert: Record<string, string>;
  /** A blocking problem with the whole file; the submit stays disabled. */
  blocker?: string;
};

/**
 * Preview of a pasted .env file. Later duplicates win. Existing keys are
 * skipped unless `overwrite`. Invalid rows name their line.
 */
export function importPreview(
  text: string,
  existing: ReadonlyMap<string, number>,
  overwrite: boolean,
  env: string,
  linked?: ReadonlyMap<string, unknown>,
): ImportPreview {
  const entries = parseDotenv(text);
  const last = new Map<string, (typeof entries)[number]>();
  for (const e of entries) {
    last.delete(e.key);
    last.set(e.key, e);
  }
  const rows: ImportRow[] = [];
  const counts: Record<ImportStatus, number> = { new: 0, overwrite: 0, skipped: 0, invalid: 0 };
  const upsert: Record<string, string> = {};
  for (const e of last.values()) {
    const error = validateKey(e.key) ?? validateValue(e.value);
    let row: ImportRow;
    if (error) row = { key: e.key, line: e.line, status: "invalid", error, value: e.value };
    else if (existing.has(e.key)) {
      row = {
        key: e.key,
        line: e.line,
        status: overwrite && !linked?.has(e.key) ? "overwrite" : "skipped",
        linked: linked?.has(e.key),
        version: existing.get(e.key),
        value: e.value,
      };
    } else row = { key: e.key, line: e.line, status: "new", value: e.value };
    counts[row.status]++;
    if (row.status === "new" || row.status === "overwrite") upsert[row.key] = row.value;
    rows.push(row);
  }
  rows.sort((a, b) => a.line - b.line);

  const sending = counts.new + counts.overwrite;
  let blocker: string | undefined;
  if (sending > LIMITS.batchMaxKeys) {
    blocker = `Import up to ${LIMITS.batchMaxKeys} keys at a time. This file has ${sending.toLocaleString("en-US")}.`;
  } else if (existing.size + counts.new > LIMITS.secretsPerEnvironment) {
    blocker = `${env} can hold ${LIMITS.secretsPerEnvironment.toLocaleString("en-US")} secrets; this import would make ${(existing.size + counts.new).toLocaleString("en-US")}.`;
  }
  return { rows, counts, upsert, blocker };
}

/** "12 new · 2 overwrite · 3 skipped · 1 invalid" (zero counts left out, except when everything is zero). */
export function importCounts(c: Record<ImportStatus, number>): string {
  const parts = [
    c.new ? `${c.new} new` : "",
    c.overwrite ? `${c.overwrite} overwrite` : "",
    c.skipped ? `${c.skipped} skipped` : "",
    c.invalid ? `${c.invalid} invalid` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing to import";
}

/** Copy-from preview from key lists only (never values). Keys that are linked in the target stay linked. */
export function copyPreview(
  sourceKeys: readonly string[],
  targetKeys: readonly string[],
  overwrite: boolean,
  linkedKeys: readonly string[] = [],
): { copy: string[]; existing: string[] } {
  const target = new Set(targetKeys);
  const existing = sourceKeys.filter((k) => target.has(k));
  const copy = sourceKeys.filter((k) => (overwrite ? !linkedKeys.includes(k) : !target.has(k)));
  return { copy, existing };
}

/** Names typed or pasted in any shape: one per line, with commas, or whole `KEY=` lines without their values. */
export function keyNames(text: string): string[] {
  const names = text.split(/\r?\n/).flatMap((line) => line.replace(/^\s*export\s+|=.*/g, "").split(/[\s,;]+/));
  return [...new Set(names.map(upperKey).filter(Boolean))];
}

export function filterKeys<T extends { key: string }>(items: T[], query: string): T[] {
  const q = query.trim().toUpperCase();
  if (!q) return items;
  return items.filter((s) => s.key.includes(q));
}

/** The projects that use a shared key, each once. */
export function projectsUsing(uses: readonly SharedKeyUse[]): string[] {
  return [...new Set(uses.map((u) => u.project))];
}
