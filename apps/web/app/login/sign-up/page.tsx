import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth-config";
import { getMe } from "@/lib/session";
import { safeNext } from "@/lib/utils";
import { withNext } from "../with-next";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Create an account · hush" };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  const [result, config] = await Promise.all([getMe(), getAuthConfig()]);
  if (result.ok) redirect(next);
  if (!config.signup) redirect(withNext("/login", next));
  return <SignUpForm next={next} config={config} />;
}
