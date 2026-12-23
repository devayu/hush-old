import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth-config";
import { githubErrorMessage } from "@/lib/auth-request";
import { getMe } from "@/lib/session";
import { safeNext } from "@/lib/utils";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · hush" };

type Search = Promise<{ next?: string | string[]; error?: string | string[] }>;

export default async function LoginPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  const [result, config] = await Promise.all([getMe(), getAuthConfig()]);
  if (result.ok) redirect(next);
  return (
    <LoginForm
      next={next}
      config={config}
      initialApiState={result.reason === "unauthenticated" ? "ok" : result.reason}
      githubError={typeof sp.error === "string" ? githubErrorMessage(sp.error) : null}
    />
  );
}
