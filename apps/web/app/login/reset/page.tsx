import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth-config";
import { getMe } from "@/lib/session";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Reset password · hush" };

/** Also where a signed-in GitHub-only user sets a first password, so it never redirects them away. */
export default async function ResetPage() {
  const [result, config] = await Promise.all([getMe(), getAuthConfig()]);
  if (!config.email) redirect("/login");
  return (
    <ResetForm
      signedInAs={result.ok ? result.me.user.email : null}
      hasPassword={!result.ok || result.me.security?.password !== false}
    />
  );
}
