import { redirect } from "next/navigation";
import { getMe } from "@/lib/session";

/** `/` redirects to the first (personal) org. */
export default async function RootPage() {
  const result = await getMe();
  if (!result.ok) {
    if (result.reason === "unauthenticated") redirect("/login");
    throw new Error("api_unreachable");
  }
  const org = result.me.orgs[0];
  if (!org) throw new Error("no_org");
  redirect(`/${org.slug}`);
}
