import type { ReactNode } from "react";
import { Visits } from "@/components/visits";
import { countsVisits } from "./site";
import { SiteFooter } from "./site-footer";

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <a
        href="#content"
        className="optical-float sr-only z-50 px-3 py-2 type-body-strong text-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      {children}
      <SiteFooter />
      {countsVisits ? <Visits /> : null}
    </>
  );
}
