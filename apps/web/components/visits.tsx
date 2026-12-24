"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { visitUrl } from "@/lib/public-pages";

function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  const url = visitUrl(event.url);
  return url ? { ...event, url } : null;
}

/**
 * Counts visits with Vercel Web Analytics: no cookies, no names. Only for the layouts of public pages, never for the
 * dashboard. The addresses are fixed because `proxy.ts` has to let them through.
 */
export function Visits() {
  return (
    <Analytics
      beforeSend={beforeSend}
      scriptSrc="/_vercel/insights/script.js"
      viewEndpoint="/_vercel/insights/view"
      eventEndpoint="/_vercel/insights/event"
    />
  );
}
