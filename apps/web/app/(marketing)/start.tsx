import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getAuthConfig } from "@/lib/auth-config";

/** The one action on the page. It follows the API: no sign-up button while new accounts are closed. */
export async function Start() {
  const { signup } = await getAuthConfig();
  return (
    <Button asChild variant="inverse" size="hero" className="w-fit">
      <Link href={signup ? "/login/sign-up" : "/login"}>{signup ? "Create an account" : "Sign in"}</Link>
    </Button>
  );
}
