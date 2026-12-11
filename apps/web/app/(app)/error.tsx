"use client";

import { ApiErrorPanel } from "@/components/q/api-error-panel";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ApiErrorPanel reset={reset} />;
}
