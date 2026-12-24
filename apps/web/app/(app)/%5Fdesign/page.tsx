import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DesignView } from "@/components/design/design-view";

export const metadata: Metadata = { title: "Design system · hush" };

/** `/_design`: the live design reference, in development only. No org slug can start with an underscore. */
export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DesignView />;
}
