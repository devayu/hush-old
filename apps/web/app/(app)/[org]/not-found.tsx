import Link from "next/link";
import { EmptyState } from "@/components/q/empty-state";
import { buttonVariants } from "@/components/ui/button";

/** Unknown org (or one this account can't see; the API answers 404 for both). */
export default function OrgNotFound() {
  return (
    <EmptyState
      title="Organization not found"
      body="It doesn't exist, or this account isn't a member."
      action={
        <Link href="/" className={buttonVariants({ variant: "secondary" })}>
          Back to your projects
        </Link>
      }
    />
  );
}
