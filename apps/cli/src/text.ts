/** For names from the API or the disk: without the characters that could move the cursor or hide a line in a terminal. */
export const printable = (s: string): string => s.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "");

/** A line for the person at the terminal. Data goes to stdout instead. */
export const say = (line = "") => process.stderr.write(`${line}\n`);

export const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

export function list(names: Iterable<string>): string {
  const all = [...names];
  return all.length > 8 ? `${all.slice(0, 8).join(", ")} and ${all.length - 8} more` : all.join(", ");
}

export const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

export function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}
