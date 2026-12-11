import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PrismaticBackdrop } from "@/components/q/prismatic-backdrop";
import { Wordmark } from "@/components/q/wordmark";
import { getMe } from "@/lib/session";
import { safeNext } from "@/lib/utils";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · hush" };

/**
 * Always renders the form unless `/v1/me` proves a live session (then goes to
 * `?next=` or `/`). Never redirects on cookie presence alone, so no loops.
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  const result = await getMe();
  if (result.ok) redirect(next);
  const apiState = result.ok || result.reason === "unauthenticated" ? "ok" : result.reason;

  return (
    <div className="relative flex min-h-dvh flex-col justify-center overflow-hidden px-4 py-12">
      <PrismaticBackdrop variant="hero" />
      <main className="q-enter relative z-10 mx-auto flex w-full max-w-96 flex-col max-sm:max-w-none">
        <Wordmark className="mb-4" />
        <LoginForm next={next} initialApiState={apiState} />
      </main>
    </div>
  );
}
