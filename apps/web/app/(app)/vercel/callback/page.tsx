import type { Metadata } from "next";
import { VercelCallback } from "@/components/vercel/vercel-callback";

export const metadata: Metadata = { title: "Connecting Vercel · hush", referrer: "no-referrer" };

type Search = Record<string, string | string[] | undefined>;

/** Where vercel.com sends the browser after someone approves hush. */
export default async function VercelCallbackPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { code, state } = await searchParams;
  return (
    <VercelCallback code={typeof code === "string" ? code : null} state={typeof state === "string" ? state : null} />
  );
}
