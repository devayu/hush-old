import { prompt } from "../agents/prompt";

export const dynamic = "force-static";

/** Plain text, so a browser shows it instead of downloading it. */
export function GET() {
  return new Response(prompt, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
