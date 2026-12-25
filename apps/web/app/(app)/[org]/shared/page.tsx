import type { SharedKeysResponse } from "@hush/shared";
import type { Metadata } from "next";
import { SharedView } from "@/components/shared/shared-view";
import { apiFetch } from "@/lib/api";
import { loadOrgPage } from "@/lib/session";

export const metadata: Metadata = { title: "Shared keys · hush" };

/** `/[org]/shared`: keys with one value for many projects. */
export default async function SharedPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ key?: string | string[]; new?: string | string[] }>;
}) {
  const [{ org: slug }, search] = await Promise.all([params, searchParams]);
  const [org, shared] = await loadOrgPage(slug, (o) => apiFetch<SharedKeysResponse>(`/v1/orgs/${o}/shared`));
  return (
    <SharedView
      org={org.slug}
      shared={shared}
      openKey={typeof search.key === "string" ? search.key : null}
      openNew={search.new === "1"}
    />
  );
}
