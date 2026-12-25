import type { CliLoginRequest } from "@hush/shared";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ConnectView } from "@/components/connect/connect-view";
import { apiFetch } from "@/lib/api";
import { load } from "@/lib/project";
import { getMe } from "@/lib/session";

export const metadata: Metadata = { title: "Connect a computer · hush", referrer: "no-referrer" };

type Search = Promise<{ request?: string | string[] }>;

/** `/connect?request=<id>`: where `hush login` sends the browser. */
export default async function ConnectPage({ searchParams }: { searchParams: Search }) {
  const { request } = await searchParams;
  const id = typeof request === "string" ? request : null;
  const [session, login] = await Promise.all([
    getMe(),
    id ? load(() => apiFetch<CliLoginRequest>(`/v1/cli-logins/${encodeURIComponent(id)}`)) : null,
  ]);
  if (!session.ok) {
    if (session.reason === "unauthenticated") redirect("/login");
    throw new Error("api_unreachable");
  }
  return <ConnectView id={id} login={login} orgs={session.me.orgs} email={session.me.user.email} />;
}
