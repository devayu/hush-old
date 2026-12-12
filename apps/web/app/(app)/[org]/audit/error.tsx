"use client";

import { ApiErrorPanel } from "@/components/q/api-error-panel";

export default function AuditError({ reset }: { error: Error; reset: () => void }) {
  return <ApiErrorPanel reset={reset} />;
}
