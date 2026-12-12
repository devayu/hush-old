import Link from "next/link";
import { EmptyState } from "@/components/q/empty-state";
import { PageHeader } from "@/components/q/page-header";
import { Button } from "@/components/ui/button";

/** Unknown project in this org (or one the session can't see; the API answers 404 for both). */
export function ProjectNotFound({ org, orgName, project }: { org: string; orgName: string; project: string }) {
  return (
    <>
      <PageHeader title="Not found" />
      <EmptyState
        title="Project not found"
        body={`There's no project called ${project} in ${orgName}. It may have been deleted.`}
        action={
          <Button asChild variant="secondary">
            <Link href={`/${org}`}>Back to projects</Link>
          </Button>
        }
      />
    </>
  );
}

export function EnvNotFound({ org, project, env }: { org: string; project: string; env: string }) {
  return (
    <EmptyState
      title="Environment not found"
      body={`${project} has no environment called ${env}.`}
      action={
        <Button asChild variant="secondary">
          <Link href={`/${org}/${project}`}>Back to {project}</Link>
        </Button>
      }
    />
  );
}
