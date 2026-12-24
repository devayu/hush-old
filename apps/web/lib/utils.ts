import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** The layout scale from globals.css, so `h-row` replaces `h-8` like any other height. */
const twMerge = extendTailwindMerge({ extend: { theme: { spacing: ["control", "row", "bar", "pane"] } } });

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Only same-origin relative paths are allowed as `?next=` targets. */
export function safeNext(next: string | null | undefined): string {
  if (!next?.startsWith("/")) return "/";
  // Parse the way the browser will: it drops tabs and newlines and reads "\\" as "/", so prefix checks miss "/\t/evil.example".
  const base = "http://same-origin.invalid";
  try {
    const url = new URL(next, base);
    if (url.origin !== base) return "/";
    const path = url.pathname + url.search + url.hash;
    return path.startsWith("//") ? "/" : path;
  } catch {
    return "/";
  }
}
