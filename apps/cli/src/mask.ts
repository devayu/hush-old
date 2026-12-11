/**
 * Mask a secret value for quickie's own diagnostics (PLAN D4).
 * Length >= 12 shows first 4 chars + `...(len)`; shorter shows `****(len)`.
 */
export function mask(value: string): string {
  if (value.length >= 12) {
    const prefix = value.slice(0, 4).replace(/[\r\n]/g, " ");
    return `${prefix}...(${value.length})`;
  }
  return `****(${value.length})`;
}
