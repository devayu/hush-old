import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getMe } from "@/lib/session";
import { safeNext } from "@/lib/utils";
import { CodeForm } from "./code-form";

export const metadata: Metadata = { title: "Authenticator code · hush" };

export default async function CodePage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  if ((await getMe()).ok) redirect(next);
  return <CodeForm next={next} />;
}
