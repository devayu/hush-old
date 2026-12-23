import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getAuthConfig } from "@/lib/auth-config";

/** The one action on the page. It follows the API: no sign-up button while new accounts are closed. */
export async function Start() {
  const { signup } = await getAuthConfig();
  return (
    <div className="flex flex-col items-start gap-4">
      <Button asChild variant="inverse" size="hero">
        <Link href={signup ? "/login/sign-up" : "/login"}>{signup ? "Create an account" : "Sign in"}</Link>
      </Button>
      {signup ? null : <p className="type-body text-white/90">New accounts are closed for now.</p>}
    </div>
  );
}
