import { prompt } from "@/lib/agent-prompt";

export const dynamic = "force-static";

/** Plain text, so a browser shows it instead of downloading it. */
export function GET() {
  return new Response(prompt, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
