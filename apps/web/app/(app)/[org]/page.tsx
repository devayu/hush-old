import { notFound, redirect } from "next/navigation";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { getMe } from "@/lib/session";

export default async function ProjectsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const result = await getMe();
  if (!result.ok) {
    if (result.reason === "unauthenticated") redirect("/login");
    // Rendered by error.tsx inside the shell.
    throw new Error("api_unreachable");
  }
  const org = result.me.orgs.find((o) => o.slug === slug);
  if (!org) notFound();

  return (
    <>
      <PageHeader title="Projects" />
      <p className="mb-4 type-caption text-foreground-3">
        Signed in as <span className="type-mono-sm text-foreground-2">{result.me.user.email}</span> · {org.name}{" "}
        <span className="type-mono-sm text-foreground-2">{org.slug}</span>
      </p>
      <EmptyState
        title="No projects yet"
        body="A project holds the secrets for one app, split into dev, staging and prod."
        caption={
          <>
            Then run <code className="type-mono-sm text-foreground-2">quickie init</code> in the repo.
          </>
        }
      />
    </>
  );
}
