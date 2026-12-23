import { redirect } from "next/navigation";
import { getMe } from "@/lib/session";

/** Where `/` lands for a signed-in browser (rewritten by proxy.ts): the first (personal) org. */
export default async function OpenPage() {
  const result = await getMe();
  if (!result.ok) {
    if (result.reason === "unauthenticated") redirect("/login");
    throw new Error("api_unreachable");
  }
  const org = result.me.orgs[0];
  if (!org) throw new Error("no_org");
  redirect(`/${org.slug}`);
}
